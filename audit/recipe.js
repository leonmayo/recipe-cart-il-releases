// Finds a schema.org Recipe on a page and returns its name and ingredient lines.
// Works as a plain browser script (sets globalThis.RecipeCart.recipe) and as a
// CommonJS module for tests.
(function (root) {
  'use strict';

  function isRecipeType(type) {
    if (!type) return false;
    const types = Array.isArray(type) ? type : [type];
    return types.some((t) => String(t).toLowerCase().replace(/^.*[/#]/, '') === 'recipe');
  }

  // Walks any JSON-LD shape (object, array, @graph, nested mainEntity) and
  // collects every node whose @type is Recipe.
  function findRecipeNodes(data, out = [], depth = 0) {
    if (!data || typeof data !== 'object' || depth > 8) return out;
    if (Array.isArray(data)) {
      data.forEach((d) => findRecipeNodes(d, out, depth + 1));
      return out;
    }
    if (isRecipeType(data['@type'])) out.push(data);
    for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
      if (data[key] && typeof data[key] === 'object') findRecipeNodes(data[key], out, depth + 1);
    }
    return out;
  }

  function decodeEntities(text) {
    return String(text)
      .replace(/&nbsp;/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&amp;/g, '&');
  }

  function cleanLine(line) {
    return decodeEntities(String(line).replace(/<[^>]*>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeIngredients(value) {
    if (!value) return [];
    const list = Array.isArray(value) ? value : [value];
    const lines = [];
    for (const item of list) {
      if (typeof item === 'string') {
        // Some sites put every ingredient in one string separated by newlines.
        item.split(/\r?\n/).forEach((l) => lines.push(l));
      } else if (item && typeof item === 'object') {
        lines.push(item.text || item.name || '');
      }
    }
    return lines.map(cleanLine).filter(Boolean);
  }

  function parseJsonLoose(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      // Some sites leave raw control characters or trailing commas.
      try {
        return JSON.parse(text.replace(/[\u0000-\u001f]+/g, ' ').replace(/,\s*([}\]])/g, '$1'));
      } catch (e2) {
        return null;
      }
    }
  }

  // Parses the text of <script type="application/ld+json"> blocks.
  function extractFromJsonLdTexts(texts) {
    const recipes = [];
    for (const text of texts) {
      const data = parseJsonLoose(text);
      if (!data) continue;
      for (const node of findRecipeNodes(data)) {
        const ingredients = normalizeIngredients(node.recipeIngredient || node.ingredients);
        if (ingredients.length) {
          recipes.push({
            name: cleanLine(node.name || node.headline || ''),
            ingredients,
            servings: node.recipeYield ? cleanLine([].concat(node.recipeYield)[0]) : '',
          });
        }
      }
    }
    // Prefer the recipe with the most ingredients (pages sometimes list teasers too).
    recipes.sort((a, b) => b.ingredients.length - a.ingredients.length);
    return recipes[0] || null;
  }

  // Microdata fallback: itemprop="recipeIngredient" / "ingredients".
  function extractFromMicrodata(doc) {
    const nodes = doc.querySelectorAll('[itemprop="recipeIngredient"], [itemprop="ingredients"]');
    if (!nodes.length) return null;
    const ingredients = Array.from(nodes)
      .map((n) => cleanLine(n.getAttribute('content') || n.textContent || ''))
      .filter(Boolean);
    if (!ingredients.length) return null;
    const scope = nodes[0].closest('[itemscope]');
    const nameEl = scope && scope.querySelector('[itemprop="name"]');
    return { name: nameEl ? cleanLine(nameEl.textContent) : cleanLine(doc.title || ''), ingredients, servings: '' };
  }

  // Plain-text fallback for sites without recipe markup (common on Israeli news
  // and food sites): find a run of ingredient-looking lines, ideally right
  // before an "אופן ההכנה" heading.
  const BULLET = /^[•·*\-–]\s*/;
  const QUANTITY_START = /^(\d|[½⅓⅔¼¾⅛]|(חצי|רבע|שליש|כוס|כוסות|כף|כפות|כפית|כפיות|קורט|קמצוץ|שתי|שני|שלוש|שלושה|ארבע|ארבעה|חמש|חמישה|צרור|חבילה|חבילת|קופסה|קופסת|מעט)\s)/;
  const METHOD_HEADING = /^(אופן ה?הכנה|הוראות ה?הכנה|ההכנה|דרך ההכנה|הכנה|instructions|directions|method|preparation)\s*:?$/i;
  const INGREDIENTS_HEADING = /^(ה?מצרכים|ה?רכיבים|ה?חומרים|מה צריך|ingredients)(?=\s|:|$)[^.]{0,30}:?$/i;

  function looksLikeIngredient(line) {
    if (line.length > 90) return false;
    return BULLET.test(line) || QUANTITY_START.test(line);
  }

  function extractFromText(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const blocks = [];
    let current = null;
    lines.forEach((line, idx) => {
      const isHeader = /:$/.test(line) && line.length < 30 && !METHOD_HEADING.test(line);
      if (looksLikeIngredient(line) || (current && isHeader)) {
        if (!current) current = { start: idx, lines: [] };
        if (!isHeader) current.lines.push(line.replace(BULLET, ''));
        current.end = idx;
      } else if (current) {
        // Allow one stray line (a photo caption) inside a block.
        const next = lines[idx + 1];
        if (next && looksLikeIngredient(next) && !METHOD_HEADING.test(line)) return;
        blocks.push(current);
        current = null;
      }
    });
    if (current) blocks.push(current);

    const scored = blocks
      .filter((b) => b.lines.length >= 3)
      .map((b) => {
        let score = b.lines.length;
        const after = lines.slice(b.end + 1, b.end + 4);
        if (after.some((l) => METHOD_HEADING.test(l))) score += 20;
        const before = lines.slice(Math.max(0, b.start - 3), b.start);
        if (before.some((l) => INGREDIENTS_HEADING.test(l))) score += 10;
        return { b, score };
      })
      .filter((x) => x.score >= 13); // needs a heading next to it, or a long list
    if (!scored.length) return null;
    // Earliest strong block wins: on multi-recipe pages that is the first recipe.
    const best = scored.find((x) => x.score >= 20) || scored.sort((a, b) => b.score - a.score)[0];
    return { name: '', ingredients: best.b.lines, servings: '' };
  }

  // Text with a line break around each block element. A page parsed with
  // DOMParser (the Android app) isn't rendered, so innerText there has no
  // line breaks and every paragraph runs into one line.
  const BLOCK_TAGS = /^(P|DIV|LI|BR|H[1-6]|TR|UL|OL|SECTION|ARTICLE|BLOCKQUOTE|TABLE|DT|DD|FIGURE|FIGCAPTION|HEADER|FOOTER)$/;
  function blockText(el) {
    const out = [];
    (function walk(n) {
      if (n.nodeType === 3) { out.push(n.nodeValue); return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG)$/i.test(n.tagName)) return;
      const block = BLOCK_TAGS.test(String(n.tagName).toUpperCase());
      if (block) out.push('\n');
      for (const c of Array.from(n.childNodes || [])) walk(c);
      if (block) out.push('\n');
    })(el);
    return out.join('');
  }

  function fromElement(el) {
    if (!el) return null;
    const rendered = el.innerText || '';
    return (rendered.includes('\n') && extractFromText(rendered)) || extractFromText(blockText(el));
  }

  // News sites (maariv) draw the ingredient list by script, but the article's
  // ld+json articleBody holds it as one line with "&bull;" between items.
  const NAMED = { bull: '•', frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', ndash: '–', mdash: '–', hellip: '…', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"' };
  function extractFromArticleBody(texts) {
    for (const t of texts) {
      const nodes = [];
      (function walk(x, depth) {
        if (!x || typeof x !== 'object' || depth > 6) return;
        if (Array.isArray(x)) return x.forEach((y) => walk(y, depth + 1));
        if (typeof x.articleBody === 'string') nodes.push(x.articleBody);
        Object.values(x).forEach((y) => walk(y, depth + 1));
      })(parseJsonLoose(t), 0);
      for (const body of nodes) {
        let text = decodeEntities(body.replace(/&([a-z]+\d*);/gi, (m, e) => NAMED[e.toLowerCase()] || m));
        text = text
          .replace(/\s*•\s*/g, '\n')
          .replace(/\s(ה?מצרכים|ה?רכיבים|ה?חומרים)(?=\s*:)/g, '\n$1')
          .replace(/\s*(אופן ה?הכנה|הוראות ה?הכנה|דרך ההכנה)\s*:?\s*/g, '\n$1\n');
        const recipe = extractFromText(text);
        if (recipe) return recipe;
      }
    }
    return null;
  }

  // Words that sit next to a plain-text ingredient list. Checked on the
  // page's textContent, which (unlike innerText) needs no layout.
  const RECIPE_WORDS = /(מצרכים|רכיבים|חומרים|מה צריך|אופן ה?הכנה|הוראות הכנה|ingredients)/i;
  function mightHaveTextRecipe(doc) {
    const body = doc.body;
    return !!body && RECIPE_WORDS.test((body.textContent || '').slice(0, 400000));
  }

  // opts.quick: for the automatic check on every page. Skips the plain-text
  // fallback (which reads innerText and so lays out the whole page) unless
  // the page mentions ingredients at all. The toolbar button checks fully.
  function extractRecipe(doc, opts = {}) {
    const texts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).map((s) => s.textContent || '');
    let recipe = extractFromJsonLdTexts(texts) || extractFromMicrodata(doc);
    if (!recipe && opts.quick && !mightHaveTextRecipe(doc)) return null;
    if (!recipe) {
      // News sites may hold a teaser in the first <article>: fall back to the body.
      recipe = fromElement(doc.querySelector('article') || doc.querySelector('main')) || fromElement(doc.body) || extractFromArticleBody(texts);
      if (recipe) {
        const h1 = doc.querySelector('h1');
        recipe.name = cleanLine((h1 && h1.textContent) || doc.title || '');
      }
    }
    if (recipe && !recipe.name) recipe.name = cleanLine(doc.title || '');
    if (recipe) {
      recipe.servingsCount = parseServings(recipe.servings);
      if (!recipe.servingsCount && doc.body) recipe.servingsCount = findServingsInText((doc.body.innerText || doc.body.textContent || '').slice(0, 200000));
    }
    return recipe;
  }

  // "4 מנות", "ל-6 סועדים", "4", "Serves 4" -> 4. Null when there's no number.
  function parseServings(text) {
    const m = String(text || '').match(/(\d{1,2})/);
    const n = m ? Number(m[1]) : NaN;
    return n >= 1 && n <= 50 ? n : null;
  }

  // Pages without recipeYield often say "(4 מנות)" near the ingredients.
  function findServingsInText(text) {
    const m = String(text || '').match(/(?:ל-?\s*)?(\d{1,2})\s*(?:מנות|סועדים|סועדות|איש)/);
    return m ? parseServings(m[1]) : null;
  }

  const api = { mightHaveTextRecipe, blockText, extractFromArticleBody, parseServings, findServingsInText, extractRecipe, extractFromJsonLdTexts, extractFromText, findRecipeNodes, normalizeIngredients, cleanLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.RecipeCart = root.RecipeCart || {};
    root.RecipeCart.recipe = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
