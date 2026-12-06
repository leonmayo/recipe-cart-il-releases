// Turns a recipe ingredient line ("2 כוסות קמח לבן, מנופה") into
// { raw, quantity, unit, name, query, pantry }.
// `query` is what we send to the store's product search.
// Works as a plain browser script and as a CommonJS module for tests.
(function (root) {
  'use strict';

  const UNICODE_FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 };

  // Longer words first so "שלושה" is tried before "שלוש".
  const WORD_QUANTITIES = [
    ['שלושת רבעי', 0.75], ['שלושה רבעים', 0.75], ['שני שליש', 2 / 3], ['שמינית', 0.125], ['שלושה', 3], ['ארבעה', 4], ['חמישה', 5], ['שתיים', 2], ['שניים', 2],
    ['שליש', 1 / 3], ['שלוש', 3], ['ארבע', 4], ['קורט', 0.1],
    ['רבע', 0.25], ['חצי', 0.5], ['אחת', 1], ['אחד', 1], ['שתי', 2], ['שני', 2], ['חמש', 5], ['מעט', 0.1],
    ['three', 3], ['half', 0.5], ['one', 1], ['two', 2], ['an', 1], ['a', 1],
  ];

  // unit key -> spellings, including Hebrew plural and construct forms.
  const UNITS = {
    cup: ['כוסות', 'כוסיות', 'כוס', 'cups', 'cup'],
    tbsp: ['כפות', 'כף', 'tablespoons', 'tablespoon', 'tbsp'],
    tsp: ['כפיות', 'כפית', 'teaspoons', 'teaspoon', 'tsp'],
    g: ['גרם', "גר'", 'גר', "ג'", 'grams', 'gram', 'g'],
    kg: ['קילוגרם', 'קילו', 'ק"ג', 'קג', 'kg'],
    ml: ['מיליליטר', 'מ"ל', 'מל', 'ml'],
    l: ['ליטרים', 'ליטר', 'liters', 'liter', 'l'],
    clove: ['שיניי', 'שיני', 'שן', 'cloves', 'clove'],
    pack: ['חבילות', 'חבילת', 'חבילה', 'אריזות', 'אריזה', 'שקיות', 'שקית', 'קרטון', 'packages', 'package', 'pack'],
    can: ['קופסאות', 'קופסת', 'קופסה', 'קופסא', 'פחיות', 'פחית', 'cans', 'can'],
    basket: ['סלסלות', 'סלסלת', 'סלסלה', 'סלסלאות', 'סלסילות', 'סלסילת', 'סלסילה'],
    jar: ['צנצנות', 'צנצנת', 'צנצנה', 'jars', 'jar'],
    bottle: ['בקבוקים', 'בקבוק', 'bottle'],
    block: ['קוביות', 'קוביית', 'קובייה', 'קוביה'],
    loaf: ['כיכרות', 'כיכר'],
    roll: ['גלילים', 'גליל'],
    handful: ['חופנים', 'חופן', 'handful'],
    head: ['ראשי', 'ראש'],
    piece: ['חתיכות', 'חתיכת', 'חתיכה', 'pieces', 'piece'],
    bar: ['חפיסות', 'חפיסת', 'חפיסה', 'טבלאות', 'טבלת', 'טבלה'],
    bunch: ['צרורות', 'צרור', 'אגודות', 'אגודה', 'bunch'],
    pinch: ['קמצוצים', 'קמצוץ', 'קורט', 'pinch'],
    cm: ['ס"מ', 'סמ', 'cm'],
    container: ['גביעים', 'גביעי', 'גביע', 'מיכלים', 'מכלים', 'מיכלי', 'מכלי', 'מיכל', 'מכל', 'containers', 'container'],
    unit: ['יחידות', 'יחידה', 'units', 'unit'],
    slice: ['פרוסות', 'פרוסה', 'slices', 'slice'],
    stalk: ['גבעולים', 'גבעולי', 'גבעול', 'ענפים', 'ענפי', 'ענף', 'stalks', 'stalk'],
    leaf: ['עלים', 'עליי', 'עלי', 'עלה', 'leaves'],
    drop: ['טיפות', 'טיפה', 'drops'],
  };

  const UNIT_LOOKUP = [];
  for (const [key, spellings] of Object.entries(UNITS)) {
    for (const s of spellings) UNIT_LOOKUP.push([s, key]);
  }
  UNIT_LOOKUP.sort((a, b) => b[0].length - a[0].length);

  // Words that describe preparation or size rather than the product.
  const DESCRIPTORS = [
    'קצוץ', 'קצוצה', 'קצוצים', 'קצוצות', 'דק', 'דקה', 'דקים', 'דקות', 'גס', 'גסה',
    'גדול', 'גדולה', 'גדולים', 'גדולות', 'בינוני', 'בינונית', 'בינוניים', 'בינוניות',
    'קטן', 'קטנה', 'קטנים', 'קטנות', 'מגורר', 'מגוררת', 'מגוררים', 'מגוררות', 'מגורד', 'מגורדת', 'מגורדים', 'מגורדות', 'מטוגן', 'מטוגנת', 'מטוגנים', 'מבושל', 'מבושלת', 'מבושלים', 'טחונות', 'פרוס', 'פרוסה',
    'פרוסים', 'חתוך', 'חתוכה', 'חתוכים', 'כתוש', 'כתושה', 'כתושים', 'כתושות',
    'מומס', 'מומסת', 'רך', 'רכה', 'קר', 'קרה', 'חם', 'חמים', 'פושרים', 'מנופה',
    'מקולף', 'מקולפת', 'מקולפים', 'שטוף', 'שטופים', 'יבש', 'יבשה', 'יבשים',
    'לקישוט', 'להגשה', 'לטיגון', 'לשימון', 'לפיזור', 'בערך', 'אופציונלי', 'רצוי', 'לבחירה', 'לפחות',
    'קלוף', 'קלופה', 'קלופים', 'קלופות', 'חצוי', 'חצויה', 'חצויים', 'חצויות', 'שבור', 'שבורה', 'שבורים',
    'סחוט', 'סחוטה', 'שטופה', 'בגודל', 'חתוכות', 'L', 'M', 'XL', 'רגיל', 'רגילה', 'רגילים', 'רגילות', 'בטמפ', "בטמפ'", 'בטמפרטורת',
    'שטופות', 'היטב', 'מושרים', 'מושרות', 'מושרית', 'מושרה', 'מופשר', 'מופשרת', 'מופשרים', 'מופשרות', 'מכוסים', 'מכוסה',
    'מופרד', 'מופרדת', 'מופרדים', 'מופרדות', 'מעוכות', 'מעוכים', 'מעוכה', 'שלמות', 'שלמים', 'מפורר', 'מפוררת', 'מפוררים',
    'מפורק', 'מפורקת', 'טרופה', 'טרופות', 'טרופים', 'מעורבב', 'מעורבבת', 'מעורבבים', 'מעורבבות', 'מסונן', 'מסוננת', 'מסוננים',
    'מסוננות', 'מקורר', 'מצונן', 'מצוננת', 'מצוננים', 'פרוסות', 'שבורות', 'לחתיכות', 'צרים', 'צרות', 'ארוכים', 'יפה', 'יפים',
    'בעובי', 'בקוטר', 'עם', 'ללא', 'בלי', 'עדיף', 'כולל', 'מקופסת', 'כמה', 'מעט', 'קלות', 'עד', 'מהמתכון', 'כשרים', 'כשר',
    'למריחה', 'לטבילת', 'לסחיטה', 'להמלחת', 'להשריית', 'להקצפת', 'לכיסוי', 'לקימוח', 'לזילוף', 'לכל', 'לגרידת', 'לחיתוך',
    'בתבנית', 'בצלחת', 'בקערית', 'במחבת', 'במים', 'במקרר', 'במגבת', 'בתנור', 'משימורים', 'מבקבוק', 'מעל', 'זילוף', 'על',
    'קנוי', 'קנויה', 'קנויים', 'פחית', 'נוסף', 'נוספת', 'נוספים', 'נוספות', 'גודל', 'בנדיבות', 'נדיבות', 'לא', 'נקי', 'נקייה', 'נקיים', 'אפוי', 'אפויה', 'אפויים', 'אפויות', 'צרוב', 'צרובים',
    'chopped', 'minced', 'diced', 'sliced', 'large', 'medium', 'small', 'fresh',
    'finely', 'roughly', 'grated', 'melted', 'softened', 'optional',
  ];
  const DESCRIPTOR_SET = new Set(DESCRIPTORS);
  const TRAILING_PHRASES = ['לפי הטעם', 'בטמפרטורת החדר', 'to taste', 'at room temperature'];

  // Things most kitchens already have. Shown, but unchecked by default.
  const PANTRY_SET = new Set([
    'מלח', 'פלפל שחור', 'פלפל שחור גרוס', 'פלפל שחור טחון', 'מים', 'שמן', 'שמן קנולה', 'שמן צמחי', 'סוכר',
    'מים רותחים', 'מים קרים', 'מים חמים', 'קרח',
    'salt', 'pepper', 'black pepper', 'water', 'oil', 'sugar', 'ice',
  ]);

  function stripNiqqud(text) {
    return text.replace(/[֑-ׇ]/g, '');
  }

  const ENTITIES = { amp: '&', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '–', rdquo: '"', ldquo: '"', rsquo: "'", lsquo: "'", frac12: '½', frac14: '¼', frac34: '¾' };
  function normalizeSpaces(text) {
    return text
      .replace(/<[^>]*>/g, ' ') // "<br />" left in some sites' recipe data
      .replace(/&(#\d+|[a-z]+\d*);?/gi, (m, e) => (e[0] === '#' ? String.fromCharCode(Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m))
      .replace(/[\u200b-\u200d\ufeff‎‏‪-‮]/g, '')
      .replace(/״/g, '"').replace(/[׳’‘]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseNumberToken(token) {
    if (!token) return null;
    let t = token.trim();
    let total = 0;
    let matched = false;
    for (const [ch, val] of Object.entries(UNICODE_FRACTIONS)) {
      if (t.includes(ch)) {
        total += val;
        t = t.replace(ch, '');
        matched = true;
      }
    }
    t = t.trim();
    if (!t) return matched ? total : null;
    const frac = t.match(/^(\d+)\/(\d+)$/);
    if (frac) return total + Number(frac[1]) / Number(frac[2]);
    const num = t.replace(',', '.');
    if (/^\d+(\.\d+)?$/.test(num)) return total + Number(num);
    return matched ? total : null;
  }

  // Reads a leading quantity: "2", "1/2", "1 1/2", "½", "1½", "2-3", "חצי", "1.5".
  function takeQuantity(text) {
    const n = '(?:\\d+\\/\\d+|\\d+(?:[.,]\\d+)?\\s*[½⅓⅔¼¾⅛]?|[½⅓⅔¼¾⅛])';
    const re = new RegExp(`^(${n})(?:\\s+(\\d+\\/\\d+))?(?:\\s*[-–]\\s*(${n}))?(?=\\s|$|[^\\d./,])\\s*`);
    const m = text.match(re);
    if (m) {
      let q = parseNumberToken(m[1]);
      if (m[2]) q += parseNumberToken(m[2]);
      // For ranges ("2-3 שיני שום") buy for the upper bound.
      if (m[3]) q = Math.max(q, parseNumberToken(m[3]));
      return { quantity: q, rest: text.slice(m[0].length) };
    }
    const lower = text.toLowerCase();
    for (const [word, val] of WORD_QUANTITIES) {
      if (lower.startsWith(word + ' ')) return { quantity: val, rest: text.slice(word.length + 1) };
    }
    return { quantity: null, rest: text };
  }

  function takeUnit(text) {
    const lower = text.toLowerCase();
    for (const [spelling, key] of UNIT_LOOKUP) {
      if (lower.startsWith(spelling.toLowerCase())) {
        const after = text.slice(spelling.length);
        // Whole word only: followed by a space, the end, or punctuation.
        if (after === '' || /^[\s,.)+]/.test(after)) return { unit: key, rest: after.trim() };
      }
    }
    return { unit: null, rest: text };
  }

  // Relative clauses: "פסטה שאוהבים", "בשר טחון שמכיל מעט שומן".
  const RELATIVE = /^(ועלי|ועליי|ועלים|ועלה)$|^ש(אוהבים|אוהבות|אוהב|אתם|מכיל|מכילה|מכילים|יש|נשאר|נשארו|לכם|לך|קניתם|בחרתם|תרצו|רוצים|מתאים|מתאימה)$/;

  // A label before the ingredient: "להגשה: אבקת סוכר", "לפיזור מעל- מעט כוסברה".
  const LABEL = /^(אופציה|אופציונלי|ל(?!ימון|ימונים|יים|בנה|בן|חם|חמני|וז|פת|קט|בבות|וביה)[א-ת']{2,}(\s[א-ת']+)?)\s*(?:[:：]|[-–](?=\s))\s*(?=\S)/;

  function isDescriptor(word) {
    word = word.replace(/[.!]+$/, '');
    if (RELATIVE.test(word)) return true;
    return DESCRIPTOR_SET.has(word) || (word.startsWith('ו') && DESCRIPTOR_SET.has(word.slice(1)));
  }

  // Common misspellings in recipe text.
  const TYPOS = [
    [/פטרוזליה/g, 'פטרוזיליה'], [/(^|\s)קוקס(\s|$)/g, '$1קוקוס$2'], [/קרונפלור/g, 'קורנפלור'], [/מוצרלב/g, 'מוצרלה'],
    [/ממרת(\s)/g, 'ממרח$1'], [/שמנת להקפצה/g, 'שמנת להקצפה'], [/(^|\s)שלהקצפה/g, '$1להקצפה'], [/ווניל/g, 'וניל'], [/(^|\s)גדלים(\s|$)/g, '$1גדולים$2'],
    [/([גזצ])י'/g, "$1'י"], [/עליי/g, 'עלי'], [/שבביי/g, 'שבבי'], [/תפו"א/g, 'תפוחי אדמה'], [/["”“]/g, ''], [/(^|\s)משקית(\s|$)/g, ' '], // "צי'פס", "גי'נג'ר"
  ];
  // Brand names: stores search better without them.
  const BRANDS = /\s+(של\s+)?(תנובה|שמרית|אסם|השף הלבן|COLLECTION|קולקשיין|דודוני|טרה|יטבתה|פאם|יאמאסה|הלמנ'ס|הלמנס)(\s.*)?$/i;
  // "פרפר של חזה עוף", "נתח שלם של חזה בקר", "שילוב של כמה צבעים של עגבניות שרי".
  const MEASURE_NOUNS = /^(פרפר|נתח|נתחי|סטייק|סטייקים|שילוב|כמות|דפים|פילטים|פרחים|פרחי|תפרחות|זילוף)(\s|$)/;

  function cleanName(text) {
    let t = text;
    for (const [re, to] of TYPOS) t = t.replace(re, to);
    t = t.replace(/\([^)]*\)/g, ' '); // parentheticals: "(כ-200 גרם)"
    t = t.replace(/([א-ת])[-־]([א-ת])/g, '$1 $2'); // "תפוחי-אדמה" -> "תפוחי אדמה"
    t = t.split(/[,;:+]|\.\s|\s[-–]|[-–](?:\s|$)|סה"כ/)[0]; // drop anything after a comma, dash, plus or sentence end ("קלופים- כ-5")
    t = t.split(/\sכ[-־]/)[0]; // "דלעת כ-500 גרם"
    // Alternatives: "דבש/ סוכר", "שמן קנולה\\זית" -> the first. "קרם\\ נוזל קוקוס",
    // "תמצית\\מחית וניל": a lone first word shares the rest -> "קרם קוקוס".
    const alts = t.split(/\s*[\/\\]\s*/);
    const altWords = (alts[1] || '').trim().split(/\s+/);
    const sharesTail = alts.length > 1 && !/\s/.test(alts[0].trim()) && altWords.length === 2 && /^(מחית|תמצית|נוזל|קרם|אבקת|קמח|שבבי|שבביי|פתיתי|ממרח|שמן)$/.test(altWords[0]);
    t = sharesTail ? alts[0].trim() + ' ' + altWords[1] : alts[0];
    t = normalizeSpaces(t);
    t = t.replace(/^(של|of)\s+/i, ''); // "2 כוסות של קמח"
    t = t.replace(/\s+(או|or)(\s+.*)?$/i, ''); // "חמאה או מרגרינה" -> "חמאה"
    t = t.replace(BRANDS, '');
    t = t.replace(/(\d+%)\s*[-–\\/]\s*\d+%/g, '$1').replace(/(\d+%)\s+שומן/g, '$1'); // "5%-9%", "16% שומן"
    for (const phrase of TRAILING_PHRASES) {
      const i = t.toLowerCase().indexOf(phrase);
      if (i > 0) t = t.slice(0, i);
    }
    // Cut at the first preparation/size word: "בצל גדול קצוץ דק" -> "בצל",
    // "בצלים קצוצים במעבד מזון" -> "בצלים".
    // Measure modifiers: "כף גדושה", "כפית שטוחה", "2 כפות מלאות סוכר".
    const words = normalizeSpaces(t.replace(/\*/g, ' '))
      .split(' ')
      .filter((w) => !/^(שטוחה|שטוחות|גדושה|גדושות|מלאה|מלאות|דחוסה|דחוסות|דחוס)$/.test(w));
    const joined = words.join(' ').replace(/(\s+(של|כ))+$/, ''); // "בעובי של כ- 2 ס"מ" leaves "של כ"
    if (MEASURE_NOUNS.test(joined) && /\sשל\s/.test(joined)) words.splice(0, words.length, ...joined.slice(joined.lastIndexOf(' של ') + 4).split(' '));
    // Size or prep words before the product: "חבילה קטנה של בצק עלים".
    // "שקית קפואה של כרוב ניצנים" -> "כרוב ניצנים קפוא".
    let frozen = false;
    while (words.length > 1 && (isDescriptor(words[0]) || words[0] === 'של' || /^קפוא(ה|ים|ות)?$/.test(words[0]))) {
      if (/^קפוא/.test(words.shift())) frozen = true;
    }
    if (frozen) words.push('קפוא');
    // "גרידת לימון מחצי לימון", "עלי כוסברה מחצי צרור": the source, not the product.
    const cut = words.findIndex((w, i) => i > 0 && (isDescriptor(w) || /^ו(מעט|קצת|חצי|רבע|קמצוץ)$/.test(w) || /^מ(חצי|[-־]?\d|לימו[ןנ]|תפוז|ליים|כמה$)/.test(w)));
    if (cut > 0) words.length = cut;
    let name = normalizeSpaces(words.filter((w, i) => w !== words[i - 1]).join(' ').replace(/[.!]+$/, '')); // "מיץ תפוזים תפוזים"
    name = name.replace(/^שימורים(\s+של)?\s+/, '').replace(/\s+של\s+/g, ' '); // "שוקיים של עוף" -> "שוקיים עוף"
    return name;
  }

  // Recipe wording -> the words stores use in product names.
  function storeQuery(name, raw, unit) {
    let q = name.replace(/\s+(טרי|טרייה|טריה|טריים|טריות)$/, '');
    // Fresh or dried herbs and spices are different products: keep that as
    // a hint for ranking ("בזיליקום טרי", "בזיליקום יבש").
    // Only the main wording counts, not "(אפשר גם טרייה)" or "... או 3 עגבניות טריות".
    const main = raw.replace(/\([^)]*\)/g, ' ').split(/\s(או|אפשר)\s|,/)[0];
    const form = /(^|\s)(טרי|טרייה|טריה|טריים|טריות)(\s|$|,)/.test(main) ? 'טרי' : /(^|\s)(יבש|יבשה|יבשים|יבשות|מיובש|מיובשת|מיובשים|מיובשות)(\s|$|,)/.test(main) ? 'יבש' : '';
    if (/^(חלקי|חתיכות|כרעי)?\s*עוף$/.test(q) && /שוקיים|ירכיים/.test(raw)) q = 'שוקיים עוף';
    q = q.replace(/^גוש\s+/, '');
    q = q.replace(/^אבקת\s+(?=נס קפה|קפה נמס)/, '');
    // "דג מסוג אמנון", "פילה דג מסוג סלמון": stores name the fish, not "דג מסוג".
    q = q.replace(/^(פילה\s+)?דג\s+(מסוג|כמו)\s+/, (m, fillet) => (fillet ? 'פילה ' : ''));
    // "דג דניס", "פילה דג סלמון": stores list the fish by its name.
    q = q.replace(/^(פילה\s+)?דג\s+(?=(דניס|לברק|אמנון|סלמון|מושט|בורי|מוסר|בס|קוד|הליבוט|נסיכת|פלמידה|סול|מקרל|ברבוני|טילפיה|לוקוס|אינטיאס|טונה)(\s|$))/, (m, fillet) => (fillet ? 'פילה ' : ''));
    if (/^ביצ(ה|ים)( קש(ה|ות))?$/.test(q) || /^(חלמון|חלמונים|חלבון|חלבונים)(\s|$)/.test(q)) q = 'ביצים';
    if (/^תפוחים(\s|$)/.test(q)) q = 'תפוח עץ';
    q = q.replace(/^תפוחי (אדמה|עץ)(?=\s|$)/, 'תפוח $1'); // stores name the singular; the plural found frozen fries
    if (q === 'קמח') q = 'קמח לבן';
    if (q === 'שמן') q = 'שמן קנולה'; // a neutral oil, not olive oil
    if (q === 'סויה') q = 'רוטב סויה';
    q = q.replace(/^שורש ג'ינג'ר$/, "ג'ינג'ר");
    q = q.replace(/^אבקת סודה לשתי(י)?ה$/, 'סודה לשתייה');
    // Stores sell the fruit, not its zest or juice: "גרידת לימון", "מיץ מחצי לימון".
    const citrus = { לימונ: 'לימון', לימון: 'לימון', ליים: 'ליים', תפוז: 'תפוז' }[(raw.match(/לימו[ןנ]|ליים|תפוז/) || [])[0]]; // "לימונים" has a medial nun
    if (q === 'לימון' && /^(tbsp|tsp|cup)$/.test(unit)) q = 'מיץ לימון'; // "2 כפות לימון סחוט"
    if (/^(גרידת|גרידה|קליפת|קליפה)(\s|$)/.test(q) && citrus) q = citrus;
    if (/^מיץ$/.test(q) && citrus) q = 'מיץ ' + { לימון: 'לימון', ליים: 'ליים', תפוז: 'תפוזים' }[citrus];
    if (/^(שם|שוום)$/.test(q) && unit === 'clove') q = 'שום'; // "4 שיניי שם"
    // Wording that store searches miss, found by testing picks at all five stores.
    if (/^מים(\s|$)/.test(q) || /^((boiling|cold|warm|hot|lukewarm|ice|tap)\s+)?water$/i.test(q)) q = 'מים';
    // Origin or style words that product names leave out: "פפריקה מרוקאית בשמן"
    // found the right products but none covered "מרוקאית", so nothing was added.
    q = q.replace(/\s+(מרוקאי|מרוקאית|מרוקאים|מרוקאיות|הונגרי|הונגרית|ספרדי|ספרדית|תימני|תימנית|עיראקי|עיראקית|פרסי|פרסית|טריפוליטאי|טריפוליטאית|בלקני|בלקנית|ביתי|ביתית|איכותי|איכותית|איכותיים|משובח|משובחת|טוב|טובה|טובים)(?=\s|$)/g, '');
    // Plain onion is "בצל": "בצל לבן" found green onion first.
    q = q.replace(/^בצל(ים)? (לבן|לבנים|לבנה|יבש|יבשים)$/, 'בצל');
    // Stores sell bell peppers as "פלפל אדום": "גמבות אדומות" found a red pomelo.
    const gamba = q.match(/^גמב(ה|ות)(\s+(אדומ|צהוב|ירוק|כתומ)\S*)?$/);
    if (gamba) q = 'פלפל ' + ({ אדומ: 'אדום', צהוב: 'צהוב', ירוק: 'ירוק', כתומ: 'כתום' }[gamba[3]] || 'אדום');
    // "פלפלים אדומים" matched a jar of roasted peppers by its plural; stores name fresh ones "פלפל אדום".
    q = q.replace(/^פלפלים (אדומים|צהובים|ירוקים|כתומים)$/, (m, c) => 'פלפל ' + { אדומים: 'אדום', צהובים: 'צהוב', ירוקים: 'ירוק', כתומים: 'כתום' }[c]);
    // "פלפלת אדומה חריפה" is the ground spice, not a pepper: it found roasted peppers.
    const pilpelet = q.match(/^פלפלת(\s+אדומה)?(\s+(חריפה|מתוקה))?$/);
    if (pilpelet) q = 'פפריקה' + (pilpelet[3] ? ' ' + pilpelet[3] : '');
    // "פלפלים מתוקים" are bell peppers: it found dried sweet pepper flakes.
    if (/^פלפל(ים)? מתוק(ים)?$/.test(q) && !/^(tsp|tbsp|pinch)$/.test(unit)) q = 'פלפל אדום';
    // Thighs and drumsticks together are whole legs: "שוקיים וירכיים" found drumsticks only.
    if (/שוקיים/.test(q) && /ירכיים/.test(q) && !/כרעיים/.test(q)) q = 'כרעיים עוף'; // "מים קרים" found a tap and micellar water
    if (/^(חצאי|חצי|רבעי|פלחי)\s+(לימון|ליים|תפוז)/.test(q)) q = q.replace(/^\S+\s+/, ''); // "חצאי לימון"
    q = q.replace(/^רכז עגבניות/, 'רסק עגבניות'); // tomato concentrate is sold as "רסק"
    if (/^גבינה( מגורדת| מגוררת)?$/.test(q) && /מגורד|מגורר/.test(raw)) q = 'גבינה צהובה מגורדת'; // found Bulgarian cheese
    q = q.replace(/^(רוטב\s+)?(וושסטר|ווסטר|וורצסטר|ורצסטר|וורסטר)\S*$/, 'ווסטרשייר');
    q = q.replace(/\s+מס['׳]?\s*\d+$/, ''); // "פסטה ספגטי מס 8"
    // Canned chopped tomatoes are sold as "עגבניות מרוסקות": "קופסת שימורי עגבניות חתוכות" found tomato puree.
    if (/^(שימורי\s+)?עגבניות(\s+(חתוכות|קצוצות))?$/.test(q) && /שימור|קופס|פחית/.test(raw) && /חתוכ|קצוצ|שימורי/.test(raw)) q = 'עגבניות מרוסקות';
    if (q === 'רסק') q = 'רסק עגבניות';
    q = q.replace(/^איטריות(?=\s|$)/, 'אטריות'); // stores spell vermicelli "אטריות"; "איטריות דקיקות" found nothing at four stores // "2 כפות רסק" found apple sauce
    if (/^צ'?ילי ירוק$/.test(q)) q = 'פלפל חריף'; // "צ'ילי ירוק" found green beans
    q = q.replace(/^(קלחי|קלח)\s+(?=תירס)/, ''); // stores sell "תירס טרי"
    q = q.replace(/^רוטב\s+(?=סרירצ'ה|סריראצ'ה|טבסקו)/, ''); // "טבסקו סרירצ'ה"
    q = q.replace(/^אבקת\s+(?=קקאו$)/, ''); // "קקאו"
    // Audit Dec 6. "אבקת קינמון" found powdered sugar and a cinnamon snack; stores sell "קינמון טחון".
    q = q.replace(/^אבקת\s+(כורכום|כמון|קינמון|פפריקה|הל|זנגביל|מוסקט)$/, '$1 טחון');
    q = q.replace(/^(אבקת|תבלין)\s+קארי(\s+צהוב(ה)?)?$/, 'קארי'); // "תבלין קארי צהוב" found curry paste
    q = q.replace(/^אגוזים(\s+(טחונים|קצוצים|גרוסים))?$/, 'אגוזי מלך'); // found nut breadcrumbs, Brazil nuts and nutmeg
    q = q.replace(/^בצלים\s+סגולים$/, 'בצל סגול'); // the matcher treats סגול as אדום
    q = q.replace(/^גרגירי\s+(?=(חילבה|כוסברה|כמון|שומר|פלפל|הל)(\s|$))/, ''); // spice seeds: "חילבה"
    q = q.replace(/^חזות\s+עוף/, 'חזה עוף'); // "2 חזות עוף"
    q = q.replace(/\s+(מלוחים|מלוחות|מלוח|מלוחה)$/, ''); // "בוטנים קלויים מלוחים"
    if (/^פלפל(ים)?(\s|$)/.test(q) && /(^|\s)חריפ(ים|ה|ות)?(\s|$)|חריף/.test(q)) q = 'פלפל חריף'; // "פלפלים ירוקים חריפים"
    // Fresh ginger root unless the recipe asks for the ground spice.
    if (/^ג'ינג'ר$/.test(q) && !/טחון|אבקת|יבש/.test(raw)) q = "ג'ינג'ר טרי";
    q = q.replace(/^(חוייאג'|חוואיג'|חוויג'|חוויאג|חוייאג)(?=\s|$)/, "חוויאג'"); // the stores' spelling
    // A spoonful of a spice is the ground spice, not fresh turmeric root.
    if (/^(כורכום|כמון|קינמון|פפריקה|הל|כוסברה)$/.test(q) && /^(tsp|tbsp|pinch)$/.test(unit) && !/טרי|קצוץ|קצוצה|זרעי|גרגירי|שלם/.test(raw)) q += ' טחון';
    if (form && !q.includes(form) && !/מיובש|עוף|בשר|דג|ביצ/.test(q)) q += ' ' + form;
    // "שעועית ירוקה חתוכה קפואה": a hint for ranking; the matcher doesn't require it.
    if (/(^|\s)(קפוא|קפואה|קפואים|קפואות|מוקפא|מוקפאת|מוקפאים|מוקפאות)(\s|$)/.test(main) && !/קפוא/.test(q)) q += ' קפוא';
    return q;
  }

  function isPantry(name) {
    const n = name.toLowerCase();
    if (PANTRY_SET.has(n) || /^מים(\s|$)/.test(n) || /^((boiling|cold|warm|hot|lukewarm|ice|tap)\s+)?water$/.test(n)) return true;
    // "מלח ופלפל", "מלח ופלפל שחור גרוס", "salt and pepper"
    return /^(מלח|salt)\s*(\s+ו|\s+and\s+|&)\s*(פלפל|pepper)/.test(n);
  }

  function parseIngredient(rawLine) {
    const raw = normalizeSpaces(String(rawLine || ''));
    let text = stripNiqqud(raw)
      .replace(/^[•*\-–·]\s*/, '')
      .replace(/\s*\([^)]*\)/g, '') // "רבע (60 מ"ל) כוס חלב"
      .replace(/⁄/g, '/') // "1⁄3"
      // "להגשה: אבקת סוכר", "אופציה- מעט שומשום": a label, then the ingredient.
      .replace(LABEL, '')
      .replace(/^(לפזר|לזלף|למרוח|להוסיף)\s+/, '') // "להגשה- לפזר מעט שומשום"
      .replace(/^קצת (פחות|יותר) מ[-־]?\s*/, '')
      .replace(/^(רבע|שליש|חצי)\s*[-–]\s*(?=(רבע|שליש|חצי)\s)/, '') // "רבע-שליש כפית מלח"
      .replace(/^בין\s+(\S+)\s+ל[-־]?\s*(?=\d)/, '$1-') // "בין ½1 ל- 2 קילו"
      .replace(/^([\d\-–]+)\s+שני(?=\s+שום)/, '$1 שיני') // "1-2 שני שום"
      .replace(/^([½⅓⅔¼¾⅛])\s+רבעי\s+/, '$1 ') // "¾ רבעי כוס"
      // Right-to-left text often shows "1½" as "½1".
      .replace(/^(כ\s*[-–־]\s*|כ(?=\d|[½⅓⅔¼¾⅛]|חצי|רבע|שליש|שלושת)|about\s+|approx\.?\s+)/i, '') // "כ-½ צרור", "כ- ¼", "כחצי" are approximate
      .replace(/^מעל\s+/, 'מעט ') // a common typo of "מעט"
      .replace(/^½\s+חצי\s+/, 'חצי ') // "½ חצי כוס" says half twice
      .replace(/^([½⅓⅔¼¾⅛])\s?(\d+)(?=\s|[-–])/, '$2$1')
      .replace(/^(\d+\s*[-–]\s*)([½⅓⅔¼¾⅛])(\d+)(?=\s)/, '$1$3$2') // "2- ½1 קילו"
      .replace(/^(\d+\/\d+)\s+(\d+)(?=\s)/, '$2 $1') // "1/2 1 ק"ג" is 1½ shown right to left
      .replace(/^(\d+)(?=[א-ת])/, '$1 '); // "2כפות"
    const q = takeQuantity(text);
    text = q.rest;
    let quantity = q.quantity;
    // "1 וחצי כפות": "and a half" before the unit.
    const takeHalf = () => {
      const m = text.match(/^ו(חצי|רבע|שליש|שלושת רבעי)\s+/);
      if (!m || quantity == null) return;
      quantity += { חצי: 0.5, רבע: 0.25, שליש: 1 / 3, 'שלושת רבעי': 0.75 }[m[1]];
      text = text.slice(m[0].length);
    };
    takeHalf();
    // Ranges and sums: "½ עד 1 כוס", "1 עד 1 וחצי קילו", "4 + 2 כוסות", "50+50 גרם".
    const more = text.match(/^(עד|\+)\s*/);
    if (more && quantity != null) {
      const q2 = takeQuantity(text.slice(more[0].length));
      if (q2.quantity != null) {
        const first = quantity;
        text = q2.rest;
        quantity = q2.quantity;
        takeHalf();
        quantity = more[1] === '+' ? first + quantity : Math.max(first, quantity);
      }
    }
    // "4 בינוניים או 700 גרם תפוחי אדמה": the weight says it better.
    const orWeight = text.match(/^(\S+)\s+או\s+(?=\d)/);
    if (orWeight && isDescriptor(orWeight[1])) {
      const q4 = takeQuantity(text.slice(orWeight[0].length));
      const u5 = takeUnit(q4.rest);
      if (u5.unit) {
        quantity = q4.quantity;
        text = q4.rest;
      }
    }
    let u = takeUnit(text);
    if (!u.unit && quantity != null) {
      // Typos of כף/כפית right after a number: "1 כך מיץ לימון", "¼ כפי מלח".
      const typo = text.match(/^(כך|כפי)\s+/);
      if (typo) u = { unit: typo[1] === 'כך' ? 'tbsp' : 'tsp', rest: text.slice(typo[0].length) };
    }
    text = u.rest.replace(/^(של|of)\s+/i, '');
    if (u.unit) {
      // "½ כוס עד 1 כוס פירורי לחם", "1 כוס ו-2 כפות מים", "¼ כפית + 2 כפיות קקאו",
      // "1 קופסה או מיכל של חומוס", "קופסת שימורים גרגירי חומוס".
      text = text.replace(/^(שימורים|קרטון)(\s+של)?\s+/, '');
      // "600 גרם או 4 1/4 כוסות קמח", "150 גרם או 3 ביצים".
      const extra = text.match(/^(עד|ועוד|ו[-־]?|\+|או)\s*(?:[\d½⅓⅔¼¾⅛][\d½⅓⅔¼¾⅛./]*(?:\s+\d+\/\d+)?\s*)?(?=\S)/);
      if (extra && extra[1] === 'או' && /\d/.test(extra[0]) && !takeUnit(text.slice(extra[0].length)).unit) text = text.slice(extra[0].length);
      if (extra) {
        const u3 = takeUnit(text.slice(extra[0].length));
        if (u3.unit) {
          if (extra[1] === '+' && u3.unit === u.unit) {
            const add = takeQuantity(text.slice(extra[1].length).trim()).quantity;
            if (add != null && quantity != null) quantity += add;
          }
          text = u3.rest.replace(/^(של|of)\s+/i, '');
        }
      }
      text = text.replace(/^(שימורים|קרטון)(\s+של)?\s+/, '').replace(/^פחות\s+(\S+\s+)?(כפות|כפיות|כף|כפית)\s+/, ''); // "כוס פחות 4 כפות חלב"
      // "עלים מ-1 ענף של תימין": the amount comes after "from".
      const from = text.match(/^מ[-־]?\s*(?=\d)/);
      if (from) {
        const q3 = takeQuantity(text.slice(from[0].length));
        const u4 = takeUnit(q3.rest);
        if (u4.unit) {
          quantity = q3.quantity;
          u = { unit: u4.unit, rest: u4.rest };
          text = u4.rest.replace(/^(של|of)\s+/i, '');
        }
      }
    }
    // A second unit word: "חבילה עלי פטרוזיליה", "2-3 ענפים של בצל ירוק".
    const u2 = takeUnit(text);
    // "עלי פילו", "עלי גפן", "עלי דפנה" are products, not leaves of something.
    const leafProduct = u2.unit === 'leaf' && /^(פילו|גפן|דפנה|בייבי|בצק|סלק|מנגולד|חסה|תרד|סיגר)([\s\\/]|$)/.test(u2.rest);
    if (u.unit && u2.unit && !leafProduct) text = u2.rest.replace(/^(של|of)\s+/i, '');
    // "גבעולי ועלי סלרי", "2 גבעולים ועלים של סלרי".
    text = text.replace(/^ו(עלי|עליי|עלים)(\s+של)?\s+/, '');
    // "כוס וחצי קמח": a unit followed by "וחצי".
    const half = text.match(/^ו(חצי|רבע|שליש|שלושה רבעים)\s+/);
    if (half) {
      quantity = (quantity || 1) + { חצי: 0.5, רבע: 0.25, שליש: 1 / 3, 'שלושה רבעים': 0.75 }[half[1]];
      text = text.slice(half[0].length);
    }
    if (quantity === null && u.unit) quantity = 1; // "כף שמן זית"
    let name = cleanName(text);
    if (/^(ממי|מי)\s+(בישול|הבישול|הסינון)/.test(name.replace(/יי/g, 'י'))) name = ''; // cooking water, nothing to buy
    return {
      raw,
      quantity,
      unit: u.unit,
      name,
      query: storeQuery(name, raw, u.unit),
      // "צ'יפס מהמתכון שלי": made from another recipe, so unchecked by default.
      pantry: isPantry(name) || /לפי הטעם|to taste|מהמתכון|מתכון באתר|כאן המתכון/i.test(raw),
    };
  }

  // Lines like "לבצק:" or "For the sauce" are section headers, not ingredients.
  function isSectionHeader(line) {
    const t = normalizeSpaces(String(line || ''));
    if (!t) return true;
    if (/[:：]$/.test(t.replace(/\([^)]*\)?/g, '').trim())) return true; // "לזיגוג: (לא חייב)"
    // Notes between the ingredients: "אפשר גם לקנות...", "סה"כ לעוגה צריך...", "ראו כאן איך...".
    if (/^(אפשר|או|היום|ראו|ראה|סה"כ|בסיום|התערובת|הערה|שימו לב|אני|מומלץ|ממליצה|ממליץ|טיפ|המלצות|המלצת|להכנת|להגיש|קומה)(\s|:|$)/.test(t)) return true;
    if (/^השימוש ב|כוס מידה של/.test(t)) return true; // "השימוש בכוס מידה של 250 מ"ל" is a note
    if (/^\*/.test(t)) return true; // footnotes: "*יש להשתמש בכוס זכוכית"
    // Method steps that slipped into the list: "מערבבים בקערה את כל החומרים".
    if (t.split(' ').length >= 4 && /^(מערבבים|מוסיפים|מחממים|אופים|יוצקים|שופכים|מניחים|מקציפים|מבשלים|מטגנים|חותכים|קוצצים|מעבירים|מכניסים|מגישים|משמנים|מרפדים|מסננים|טורפים|לשים)\s/.test(t)) return true;
    const noAmount = t.replace(/^[\d\s\-–½⅓⅔¼¾⅛/]+/, '').replace(/^(יחידה|יחידות|חבילה|חבילת|חבילות|גליל|גלילים|שקית)\s+/, '');
    if (/^(תבנית|תבניות|סיר|מחבת|קערה|קערית|צלחת|צלוחית|קורצן|מחצלת|סכין|מקלות עץ|שיפודי|שיפודים|נייר|ניילון|רדיד|כיסוי|שקית זילוף|זילוף עם|שקית בד|שקית זיפר|בד|מכשיר|סנו)(\s|$)/.test(noAmount) || /סנו סושי/.test(t)) return true; // equipment, sponsored kitchenware
    if (/\d/.test(t.replace(/\([^)]*\)/g, '')) || t.split(' ').length > 3 + (t.match(/\([^)]*\)/g) || []).join(' ').split(' ').length) return false;
    const bare = t.replace(/\s*\([^)]*\)/g, '').trim(); // "לעוגה (תבנית עגולה מקרטון בקוטר 14 ס"מ)"
    if (bare === 'תיבול') return true;
    // "לחזה עוף", "למוקפץ": short lines that start with "ל" (for the ...).
    if (bare.split(' ').length <= 2 && /^ל[א-ת]{2,}/.test(bare) && !/^(לימון|לימונים|ליים|לבנה|לבן|לחם|לחמניות|לחמניה|לוז|לפת|לקט|לבבות|לוביה)(\s|$)/.test(bare)) return true;
    return /^(לבצק|למילוי|לרוטב|לציפוי|לקרם|להגשה|לקישוט|לתערובת|לבלילה|for the\s)/i.test(t);
  }

  // Recipes often list the same thing twice (garlic for the meatballs and for
  // the sauce). Keep one row per product, remembering every original line.
  // Rough Hebrew stem so "בצל" and "בצלים", "ביצה" and "ביצים" count as one.
  function stemKey(name) {
    return name
      .toLowerCase()
      .split(' ')
      .map((w) => {
        let x = w.replace(/יי/g, 'י');
        if (x.length > 4) x = x.replace(/(ים|ות)$/, '');
        if (x.length > 3) x = x.replace(/[הת]$/, '');
        return x;
      })
      .join(' ');
  }

  function mergeDuplicates(items) {
    const byName = new Map();
    const out = [];
    for (const item of items) {
      const key = stemKey(item.query || item.name);
      const existing = byName.get(key);
      if (existing) {
        existing.raw += ' + ' + item.raw;
        if (existing.unit === item.unit && existing.quantity != null && item.quantity != null) existing.quantity += item.quantity;
        existing.pantry = existing.pantry && item.pantry;
      } else {
        const copy = { ...item };
        byName.set(key, copy);
        out.push(copy);
      }
    }
    return out;
  }

  // "1/2 כפית סוכר, 1/2 כפית מלח, 1/2 כפית פפריקה" is three ingredients.
  // "תיבול: כף סילאן, כף רוטב סויה, מלח ופלפל לפי הטעם" and
  // "4 כפות גדושות סילאן, 3 שיני שום כתושות, רבע כפית פלפל שחור" hold several
  // ingredients. "2 בצלים, קצוצים" and "500 גרם חזה עוף, חתוך לקוביות" don't.
  const LIST_LABEL = /^([^:\d]{2,30}?)\s*(\([^)]*\))?\s*:\s*(\S.*)$/;
  function splitCombined(line) {
    let text = String(line || '');
    let optional = false;
    let label = text.match(LIST_LABEL);
    // Only real labels: "תיבול:", "לפיזור מעל:", not "קממבר אפוי: מניחים את הגבינה...".
    if (label && (isSectionHeader(text) || !/^(ל[א-ת]|תיבול|תוספות|רטבים|אופציה|אופציונלי|הכנת)/.test(label[1]))) label = null;
    if (label) {
      optional = /לפי הטעם|לא חובה|אופציונלי|תוספות|רטבים|להגשה|לפיזור|לקישוט|לזילוף/.test(label[1] + (label[2] || ''));
      text = label[3];
    }
    const parts = text.split(/,\s*(?![^(]*\))/).map((p) => p.trim()).filter(Boolean); // not inside brackets
    const amount = (p) => /^(כ[-־]?\s*)?(\d|[½⅓⅔¼¾⅛]|חצי|רבע|שליש|שני|שתי|שלושת|כף|כפות|כפית|כפיות|כוס|כוסות|קמצוץ|מעט|שן|שיני|קורט)/.test(p);
    const minor = (p) => /לפי הטעם/.test(p) || (p.split(' ').length <= 3 && !isDescriptor(p.split(' ')[0]) && !/^(עם|ללא|בלי|או|כ|עדיף|אפשר|לא)(\s|$)/.test(p));
    // "2 קילו תפוחי אדמה, כ-8 תפוחי אדמה" says the same amount twice.
    const restated = parts.slice(1).some((p) => /^כ\s*[-־]?\s*[\d½]|סינון/.test(p));
    const isList = parts.length > 1 && !restated && parts.filter(amount).length >= (label ? 1 : 2) && parts.every((p) => amount(p) || minor(p));
    const out = isList || (label && parts.length > 1) ? parts : [text];
    return out.map((p) => (optional && !/לפי הטעם/.test(p) ? p + ' לפי הטעם' : p));
  }

  function parseIngredients(lines) {
    return mergeDuplicates(
      lines.flatMap(splitCombined).filter((l) => !isSectionHeader(l)).map(parseIngredient).filter((i) => i.name)
    );
  }

  const api = { parseIngredient, parseIngredients, mergeDuplicates, stemKey, isSectionHeader, isPantry, cleanName, takeQuantity };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.RecipeCart = root.RecipeCart || {};
    root.RecipeCart.ingredients = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
