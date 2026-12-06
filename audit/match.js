// Store-independent product matching. Every store adapter turns its own
// search results into "candidates" of this shape:
//   { store, code, name, brand, price, priceText, inStock,
//     soldByWeight, size: {amount, unit} | null, image, url, raw }
// and these helpers rank them against an ingredient query.
// Works as a plain browser/worker script and as a CommonJS module for tests.
(function (root) {
  'use strict';

  function words(text) {
    return String(text || '')
      .toLowerCase()
      // Store abbreviations: Carrefour's "תפו"א" (potatoes), Tiv Taam's "תפוע" (apples).
      .replace(/תפו["״'`׳]?א(?=$|[^א-ת])/g, 'תפוח אדמה')
      .replace(/תפו["״'`׳]?ע(?=$|[^א-ת])/g, 'תפוח עץ')
      .replace(/["'״׳%`’‘]/g, '')
      .replace(/([א-ת])(\d)/g, '$1 $2') // "חמד16%"
      .split(/[^0-9a-z֐-׿]+/)
      .filter(Boolean);
  }

  // Hebrew nouns change their ending between singular, plural and construct
  // forms (עגבנייה / עגבניות, ביצה / ביצים). Compare on a rough stem.
  // Final letters too: "מלפפונים" stems to "מלפפונ", and "מלפפון" must match it.
  const FINALS = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
  function stem(word) {
    return stemWord(word).replace(/[ךםןףץ]/g, (c) => FINALS[c]);
  }

  function stemWord(word) {
    // "חוייאג'" / "חוויאג'": stores and recipes double ו and י differently.
    let w = word.replace(/יי/g, 'י').replace(/וו/g, 'ו');
    if (/^חו+י*א?י*ג$/.test(w)) return 'חויאג'; // חוויאג' / חוייאג' / חווג' / חוואיג'
    if (/^סריר?א?צה$/.test(w)) return 'סרירצה'; // סרירצ'ה / סריראצה
    if (w === 'תימין') return 'טימין'; // recipes write תימין, stores טימין
    if (/^סגול(ה|ים|ות)?$/.test(w)) return 'אדום';
    if (w === 'חאנות') return 'חנות'; // "ראס אל חאנות"
    if (w === 'על') return 'אל'; // "ראס על חנות"
    if (w === 'גרעיני') return 'גרגירי'; // "גרעיני תירס מתוק" // "בצל סגול" is "בצל אדום" at most stores
    if (w === 'לריזוטו' || w === 'ארבוריו') return 'ריזוטו'; // "אורז לריזוטו" is "אורז ארבוריו"
    if (w.length > 4) w = w.replace(/(ים|ות|יות)$/, '');
    if (w.length > 3) w = w.replace(/[הת]$/, '');
    return w;
  }

  // Packaging and size words say nothing about what the product is.
  const NEUTRAL = new Set(['מארז', 'ארוז', 'ארוזה', 'ארוזים', 'ארוזות', 'בשקית', 'במיכל', 'בצנצנת', 'יחידה',
    'יבש', 'יבשה', 'מיובש', 'טרי', 'טרייה', 'טריה', 'טריים', 'טריות', 'גרם', 'גר', 'גרמים', 'קג', 'ליטר', 'מל', 'יח',
    // Store brands in product names ("מלח שולחן 1 ק"ג רמי לוי").
    'רמי', 'לוי', 'רמילוי', 'שופרסל', 'שקיל',
    'צמד', 'שלישיית', 'שלישייה']); // "צמד פטריות שמפיניון טריות" is a two-pack
  // Words that usually mean a special or different product than a recipe wants.
  const PENALIZED = ['קפוא', 'מוקפא', 'מוקפאת', 'אורגני', 'אורגנית', 'אורגניים', 'אורגניות', 'גלוטן', 'ללג',
    'מנה', 'חטיף', 'חטיפי', 'צבע', 'שיער', 'דיאט', 'ללתס', 'עוגיות', 'למדיח', 'תפזורת', 'סלט', 'לניקיון', 'ציפס', 'סוכריות', 'סוכריה', 'ברז', 'עוגה', 'עוגת', 'קפה', 'חליטת', 'חליטה',
    'מוחמץ', 'מוחמצים', 'מוחמצת', 'כבוש', 'כבושים', 'כבושה', 'חמוצים', 'ממולא', 'ממולאים', 'משקה', 'משקאות',
    'מבושל', 'מבושלת', 'מבושלים', 'בואקום', // precooked corn in vacuum packs
    'קלוי', 'קלויה', 'קלויים', 'קלויות', // a jar of roasted peppers for "פלפלים אדומים"
    'בחומץ', // pickled cucumbers for "מלפפון"
    'מסוכרים', 'מסוכרות', 'מסוכר', // candied hazelnuts for "אגוזים"
    'מיובשת', 'מיובשים', 'מיובשות']; // dried banana for "בננה"
  // Shufersal has no aisles in its search results, so canned goods and fresh
  // produce are told apart by their names too.
  const CANNED_NAME = /(^| )(בקופסא|בקופסה|קופסת|שימורי)( |$)/; // pickles are penalized above
  const FRESH_NAME = /(^| )(טרי|טריה|טרייה|טריים|טריות|שורש)( |$)/; // "שורש ג'ינג'ר"
  // Drinks that name a spice for their flavour: "קפה הל", "חליטת ג'ינג'ר".
  const DRINK_NAME = /(^| )(קפה|תה|חליטת|חליטה|בירה|קפסולות)( |$)/;
  // Names that start like the query but are another product: citric acid
  // is "מלח לימון", vanilla sugar is "סוכר וניל".
  const OTHER_PRODUCTS = ['מלח לימון', 'סוכר וניל', 'סוכר וניליה', 'אגוז מוסקט']; // nutmeg for "אגוזים טחונים"
  // Ground or whole, a spice is the same purchase: "הל טחון" may be sold as "הל".
  const SPICES = new Set(['הל', 'כמון', 'כורכום', 'קינמון', 'פפריקה', 'צילי', 'גינגר', 'זנגביל', 'כוסברה', 'סומק', 'ציפורן', 'שומר', 'חילבה', 'מוסקט']);
  const GROUND = /^(טחון|טחונה|גרוס|גרוסה)$/;
  // Ground meat shares the word "טחון" with ground spices.
  const MEAT_NAME = /(^| )(בשר|בקר|עוף|הודו|כבש|טלה|עגל|קציצות|המבורגר|קבב|אסאדו|צלעות|אנטריקוט|פרגית|שווארמה|כתף|צוואר)( |$)/;
  // Details that product names often leave out: tahini is "טחינה אלארז".
  const DETAILS = new Set(['גולמית', 'גולמי']);
  // "קפוא" in a query is a preference, not a requirement: the store may file
  // the product as frozen without saying so in its name.
  const FROZEN = /^(קפוא|קפואה|קפואים|קפואות|מוקפא|מוקפאת|מוקפאים|מוקפאות)$/;
  const isFrozen = (cand) => /קפוא|מוקפא/.test(`${matchName(cand)}`);
  // White is the default variety: "תפוח אדמה לבן", "סוכר לבן" are what a recipe means.
  const DEFAULT_VARIETY = new Set(['לבן', 'לבנה', 'לבנ']); // 'לבנ' is the stem
  const WHITE_BY_DEFAULT = new Set(['תפוח', 'סוכר', 'קמח', 'אורז']); // but not "ממרח שוקולד לבן"

  // Aisles a cooking ingredient doesn't come from.
  const WRONG_AISLE = /חטיפ|ממתק|ניקיון|כביסה|מרכך|כלים|אסלה|טואלטיקה|קוסמטיקה|טיפוח|תינוק|פארם|חד פעמי|בעלי חיים|מזון לחיות|קישוט|כלי מטבח|אביזר|רחצה|היגיינה|מטהר/;
  // Aisles that sell no food at all: cleaning baking soda is never "סודה לשתייה".
  // An egg slicer in "כלי מטבח" for "ביצה קשה", a bath strap in "אביזרי רחצה" for "רצועות סינטה".
  const NON_FOOD_AISLE = /ניקיון|ניקוי|כביסה|מרכך|אסלה|טואלטיקה|קוסמטיקה|טיפוח|פארם|חד פעמי|בעלי חיים|מזון לחיות|כלי מטבח|כלי בית|אביזר|רחצה|היגיינה|מטהר/;
  // Fresh produce is what a recipe means by "עגבניות" or "פטרוזיליה"; canned
  // goods only when the recipe says so.
  const FRESH_AISLE = /^(ירקות|פירות)( טריים| ארוזים)?$|עשבי תיבול/; // tested per category level
  const DRIED_AISLE = /יבשים|מיובשים/;
  const CANNED_AISLE = /שימור|חמוצ/;
  const CANNED_WORDS = /רסק|מרוסק|מחית|שימור|קופס|משומר|רוטב/;

  // --- Wrong products found by the Dec 6 audit (5 stores x 180 ingredients) ---
  // A word in the name that makes it another kind of product than the
  // query: "קציצות עדשים כתומות" for "עדשים כתומות", "לחמית אגוזים" for
  // "אגוזים", "קפה הל" for "הל טחון", "ממרח קארי" for "קארי".
  const KINDS = new Set(['לחמית', 'ציפוי', 'רוטב', 'ממרח', 'מחית', 'משקה', 'חטיף', 'חטיפי', 'ביסלי', 'ציפס', 'עוגיות', 'עוגת', 'עוגה', 'קרם', 'רביולי',
    'דניאלה', 'מעדן', 'תה', 'קפה', 'קפסולות', 'בירה', 'סודה', 'יוגורט', 'גלידה', 'שניצל', 'סירופ', 'ריבת', 'ריבה', 'קציצות', 'שנייק', 'מרק', 'סלטי', 'גבינה', 'גבינת',
    'אטריות', 'פסטה', 'נודלס', 'קטשופ', 'מיונז',
    'דגני', 'גרנולה', 'מוזלי', 'קרקר', 'ליקר', 'איולי', 'נקניקיות', 'נקניק', 'פסטרמה', 'שורש',
    'בייגלה', 'פריכיות', 'קינדר', 'וופל', 'ופל', 'גלידה']); // "צ'וקטה בייגלה סרירצ'ה", "קינדר ביצת הפתעה" // "דגני סלקט בננה", "נקניקיות פרגיות", "שורש פטרוזיליה" // "אטריות עדשים כתומות", "קטשופ סרירצ'ה"
  // Named cheeses: "מוצרלה" is "גבינת מוצרלה", "גבינת קוטג'" is "קוטג' 9%".
  const CHEESES = new Set(['מוצרלה', 'פרמזן', 'פטה', 'בולגרית', 'קוטג', 'ריקוטה', 'מסקרפונה', 'חלומי', 'צפתית', 'גאודה', 'צדר', 'ברי', 'קממבר', 'כנען', 'חמד',
    'עיזים', 'רוקפור', 'גורגונזולה', 'אמנטל', 'גבע', 'עמק', 'שמנת', 'לבנה', 'צהובה', 'מלוחה', 'קשה']);
  const SAUCES = /^(סרירצה|טבסקו|טריאקי|פסטו|ברביקיו|ווסטרשייר|הויסין|צימיצורי|קטשופ|סויה)$/;
  // A named cheese in a product for a query that names no cheese: "פטה שקדים עשבי תיבול".
  const NAMED_CHEESES = /^(מוצרלה|פרמזן|פטה|בולגרית|קוטג|ריקוטה|מסקרפונה|חלומי|צפתית|גאודה|צדר|קממבר)$/;
  // Drinks aisles: "כנען אדום-דלתון" (a wine) for "גבינת כנען".
  const DRINK_AISLE = /משקאות|שתייה|שתיה|פחיות|יין|יינות|בירה|בירות|אלכוהול|ליקר|מיצים|(^|[\s,/])(קפה|תה)([\s,/]|$)/;
  const DRINK_QUERY = /(^| )(יין|ערק|בירה|וודקה|ליקר|ברנדי|קוניאק|רום|משקה|מיץ|קפה|תה|נס)( |$)/;
  const CHEESE_ADJECTIVES = new Set(['שמנת', 'לבנה', 'צהובה', 'מלוחה', 'קשה']);
  const isCheese = (w) => /^גבינ/.test(w);
  const kindOf = (w) => (KINDS.has(w) ? w : w.endsWith('ת') && KINDS.has(w.slice(0, -1) + 'ה') ? w.slice(0, -1) + 'ה' : ''); // "גלידת"
  const kindBase = (w) => kindOf(w) || (/^[בו]/.test(w) && kindOf(w.slice(1))) || ''; // "ברוטב"; "לקציצות" is only a use
  // Form words in a name that the query lacks: seeds, flour, juice, oil, extract.
  const NAME_FORMS = /^(זרעי|קמח|מיץ|שמן|תמצית|רכז)$/;
  function kindConflict(query, name) {
    const q = words(query);
    const n = words(name).filter((w) => !NEUTRAL.has(w) && !/^\d/.test(w));
    // The query names the kind and the name starts with it: "ממרח עוגיות לוטוס" for "ממרח לוטוס".
    if (kindBase(q[0] || '') && n.length && kindBase(n[0]) === kindBase(q[0])) return false;
    // "זרעי סלרי" for "שורש סלרי", "מיץ לימון" for "לימון", "שמן שומשום" for "שומשום".
    if (n.some((w) => NAME_FORMS.test(w) && !q.includes(w)) && !q.some((w) => /^(ציה|פשתן|קנבוס)$/.test(w))) return true;
    const qBases = new Set(q.map((w) => kindBase(w) || w));
    const qHasCheese = q.some((w) => isCheese(w) || (CHEESES.has(w) && !CHEESE_ADJECTIVES.has(w))); // "ביצה קשה" is no cheese
    return words(name).some((w) => {
      if (NAMED_CHEESES.test(w)) return !qHasCheese;
      const base = kindBase(w);
      if (!base || qBases.has(base)) return false;
      if (isCheese(base)) return !qHasCheese;
      if (base === 'לחמית' && q.includes('פירורי')) return false; // breadcrumbs
      if (base === 'רוטב' && SAUCES.test(stem(q[0] || ''))) return false; // "רוטב פלפל חריף סריראצה"
      if (base === 'סלטי' && q.includes('סלט')) return false;
      if (base === 'שורש' && q.some((w) => /^(גינגר|זנגביל|כורכום|חזרת|סלרי)$/.test(w))) return false; // "שורש ג'ינג'ר"
      if (base === 'עוגה' || base === 'עוגת') return !q.some((w) => /^עוג/.test(w));
      return true;
    });
  }

  // Meat and fish: "בשר הודו טחון" is not "בשר בקר טחון", and "שריר עגל
  // בננה" (a veal cut) is not "בננה".
  const MEAT_KINDS = ['בקר', 'עוף', 'הודו', 'כבש', 'טלה', 'עגל', 'דג', 'סלמון', 'טונה', 'חזיר'];
  const MEAT_WORDS = /^(בשר|בקר|עגל|עוף|הודו|כבש|טלה|שריר|דג|דגים|סלמון|טונה)$/;
  const CUTS = /^(כנפ|שוק|פרגי|חזה|ירכ|כרעי|צלי|אסאדו|סינטה|אנטריקוט|פילה|שניצל|קציצ|המבורגר|כבד|לבבות|צוואר|גרונות|קורקבנים|נקניק|קבב|שווארמה|רוסטביף|צלעות|כתף|ספריבס|טחון|כרע|דניס|לברק|אמנון|בורי|מוסר|קוד|הליבוט|נסיכת|מקרל|ברבוני|טילפיה|לוקוס|אינטיאס|פלמידה|סול|שרימפס|קלמרי)/;
  const kindsIn = (ws) => MEAT_KINDS.filter((k) => ws.some((w) => w === k || stem(w) === k || w === k + 'ים'));
  function meatConflict(query, name) {
    const q = words(query);
    let n = words(name);
    const flavour = n.findIndex((w) => /^(בטעם|טעם)$/.test(w));
    if (flavour >= 0) n = n.slice(0, flavour); // "אבקת מרק בטעם עוף" has no chicken in it
    const qk = kindsIn(q);
    const nk = kindsIn(n);
    if (qk.length && nk.length && !nk.some((k) => qk.includes(k))) return true;
    if (qk.length && n.some((w) => /^(טבעוני|טבעונית|צמחי|צמחית|תחליף)$/.test(w))) return true; // "שווארמה טבעונית" for "שווארמה הודו"
    // A produce, pantry or spice query never wants a meat product ("תבלין קציצות").
    const qMeaty = !/^(תבלין|תיבול|תערובת)$/.test(q[0] || '') && q.some((w) => MEAT_WORDS.test(w) || CUTS.test(w));
    return !qMeaty && n.some((w) => MEAT_WORDS.test(w));
  }

  // Varieties the recipe didn't ask for: "עגבניות שרי" for "עגבניות".
  const VARIETIES = /^(שרי|בייבי|מיני|קוקטייל|שיטאקי|שינוקי|שימגי|פורטובלו|יער|ענק)$/;
  function isVariety(query, cand) {
    const q = words(query);
    return words(cand.name).some((w) => VARIETIES.test(w) && !q.includes(w));
  }

  // Query words that only say what kind of thing it is. A "maybe" offer must
  // match a word that says which one: "אבקת סוכר" is no "אבקת פסיליום".
  const GENERIC = new Set(['אבקת', 'אבקה', 'קמח', 'תבלין', 'תבליני', 'רוטב', 'גבינת', 'גבינה', 'מיץ', 'שמן', 'תערובת', 'עלי', 'עלים', 'זרעי', 'זרעים',
    'פסטה', 'אטריות', 'ממרח', 'תמצית', 'חמאת', 'רכז', 'בשר', 'גרגירי',
    'קפה', 'פלפל', 'רצועות', 'שלם', 'שלמה', 'שלמים', 'גרעיני', 'נתחי', 'בצלצלי',
    'סטייק', 'פירורי', 'ריבת', 'סלט']); // "סטייק דנוור" is no "סטייק פרגית", "ריבת תות" no "ריבת תפוזים" // "קפה טורקי" is no "נס קפה", "פלפל אדום" no "פלפל צ'ילי"
  // Words that name the form: without them it's another product
  // ("קמח תפוחי אדמה" is not potatoes, "זרעי כוסברה" not fresh coriander).
  const FORMS = new Set(['קמח', 'מיץ', 'שמן', 'רוטב', 'זרעי', 'תמצית', 'חמאת', 'ממרח', 'רכז', 'ריבת', 'לשתייה', 'לשתיה', 'לריזוטו', 'לסושי', 'לפופקורן']); // drinking yogurt
  function nearMatch(query, name) {
    const q = words(query).filter((w) => !NEUTRAL.has(w) && !/^\d/.test(w));
    const n = nameWords(name).map(stem);
    const has = (w) => n.some((x) => wordMatches(x, stem(w)));
    const generic = (w) => GENERIC.has(w) || GENERIC.has(w.replace(/י$/, '')); // "פלפלי צ'ילי"
    // The first word that says which product must be there: "אורז פרסי" is no "לימונים פרסים".
    const head = q.find((w) => !generic(w));
    if (!head || !has(head)) return false;
    // "אבקת מרק" is not "שקדי מרק"; but "אבקת קינמון" may be "קינמון טחון".
    // "עוף טחון" is not "עוף מחולק"; a spice may be sold whole or ground.
    const isForm = (w) => FORMS.has(w) || ((w === 'אבקת' || GROUND.test(w)) && !SPICES.has(head) && head !== 'קארי');
    // A spice blend must be a spice: "קציצות המבורגר" is no "תבלין קציצות".
    if (q[0] === 'תבלין' && !nameWords(name).some((w) => /^(תבלין|תיבול|תערובת)$/.test(w))) return false;
    return q.every((w) => !isForm(w) || has(w));
  }
  // Sweets and snack aisles: a Kinder egg in "ביצי שוקולד", "אמיצ'לי אגוז" in "וופלים".
  const SWEETS_AISLE = /ממתק|שוקולד|סוכריות|וופל|ביסקוו|עוגיות|חטיפ|בייגלה|פריכיות/;
  const SWEETS_QUERY = /שוקולד|סוכרי|וופל|ביסקוו|עוגי|חטיף|ממתק|בייגלה|פריכי|קקאו|לוטוס|מרשמלו|סוכריות/;
  // Leaf aisles that name another kind of product: "פרוטיס אננס/מלון" in "יוגורט"
  // for "מלון", "זית ירוק עשבי תיבול" in "זיתים", "לחם כפרי אגוזים" in "לחמים".
  const LEAF_KINDS = [[/(^| )יוגורט/, /יוגורט|לבנה|לבן/], [/(^| )זיתים/, /זית/], [/(^| )קטשופ/, /קטשופ/], [/(^| )גלידו?ת/, /גליד/],
    [/(^| )לחמים/, /לחם|לחמני|באגט|פית|חל[הו]|טורטי|בייגל|פרנה|ציאבטה|מצ/], [/נקניק/, /נקניק|קבנוס|סלמי|פסטרמה|מורטדלה/]];
  // Pickled is another form: "מלפפונים בחומץ עלי דפנה פטרוזיליה" for "עלי פטרוזיליה".
  const PICKLED = /(^| )(בחומץ|חומץ|כבוש|כבושה|כבושים|כבושות|מוחמץ|מוחמצת|מוחמצים|חמוצים|במלח)( |$)/;
  const drinkConflict = (query, cand) => {
    // The leaf aisle only: top levels are broad ("לחמים עוגות ועוגיות", "חלב ומשקאות חלב").
    const cat = String(cand.category || '').split(' / ').pop();
    const q = words(query).join(' ');
    if (LEAF_KINDS.some(([leaf, wants]) => leaf.test(cat) && !wants.test(q))) return true;
    if ((PICKLED.test(words(cand.name).join(' ')) || /חמוצ/.test(cat)) && !PICKLED.test(q) && !/חמו[צץ]|חומץ/.test(q)) return true;
    return (DRINK_AISLE.test(cat) && !DRINK_QUERY.test(q)) || (SWEETS_AISLE.test(cat) && !/פיצוח|אגוז|שקד/.test(cat) && !SWEETS_QUERY.test(q));
  };
  const isOtherProduct = (query, name) => {
    const n = words(name).join(' ');
    const q = words(query).join(' ');
    return OTHER_PRODUCTS.some((p) => n.startsWith(words(p).join(' ')) && !q.includes(words(p).join(' ')));
  };

  function nameWords(name) {
    return words(name).filter((w) => !NEUTRAL.has(w) && !/^\d+(גר?|גרם|מל)?$/.test(w));
  }

  // The name plus "קפוא" when the store files the product as frozen, so
  // "אפונה קפואה" finds "אפונה גינה" from the frozen aisle.
  function matchName(cand) {
    return /קפוא/.test(String(cand.category || '')) ? `${cand.name} קפוא` : cand.name;
  }

  // Same word, or one is the other plus a short Hebrew ending (plural,
  // construct, feminine). "כוסמ" must not match "כוסמין".
  const ENDING = /^(ים|ות|ה|ת|י|ית|יה)$/;
  function wordMatches(a, b) {
    if (a === b) return true;
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    if (short.length < 2) return false; // the "ל" of "1 ל'" is no "ליים" (stemmed "לים")
    return long.startsWith(short) && ENDING.test(long.slice(short.length));
  }

  // Share of the query's words that appear in the product name (0..1).
  // In longer queries a trailing colour is a detail stores often leave out
  // ("קמח כוסמת ירוקה" -> "קמח כוסמת"). In "בצל ירוק" it's the product.
  const COLOURS = new Set(['ירוק', 'ירוקה', 'צהוב', 'צהובה', 'אדום', 'אדומה', 'לבן', 'לבנה']);

  function coverage(query, name) {
    // Numbers ("38%") are a detail: names write fat levels in many forms.
    let qw = words(query).filter((w) => !NEUTRAL.has(w) && !/^\d/.test(w));
    if (qw.length >= 2) qw = qw.filter((w, i) => !(i > 0 && (FROZEN.test(w) || DETAILS.has(w))));
    if (qw.length >= 3) qw = qw.filter((w, i) => !(i > 0 && COLOURS.has(w)));
    if (qw.length >= 2 && SPICES.has(qw[0])) qw = qw.filter((w, i) => !(i > 0 && GROUND.test(w)));
    // "גבינת קוטג'" is sold as "קוטג' 9%", "בשר צלי כתף" as "צלי כתף".
    if (qw.length >= 2 && isCheese(qw[0]) && CHEESES.has(qw[1]) && !['שמנת', 'לבנה', 'צהובה', 'מלוחה', 'קשה'].includes(qw[1])) qw = qw.slice(1);
    if (qw.length >= 3 && qw[0] === 'בשר') qw = qw.slice(1);
    const q = qw.map(stem);
    const n = nameWords(name).map(stem);
    if (!q.length) return 0;
    return q.filter((w) => n.some((x) => wordMatches(x, w))).length / q.length;
  }

  // Higher is better. Rewards names that cover the query words, mention them
  // early, and are short (plain "קמח לבן" beats "עוגיות קמח לבן").
  function scoreCandidate(query, cand) {
    const allQ = words(query).filter((w) => !NEUTRAL.has(w) && !/^\d/.test(w));
    const wantsFrozen = allQ.some((w, i) => i > 0 && FROZEN.test(w));
    let qw = allQ.filter((w, i) => !(i > 0 && (FROZEN.test(w) || DETAILS.has(w))));
    if (qw.length >= 2 && isCheese(qw[0]) && CHEESES.has(qw[1]) && !CHEESE_ADJECTIVES.has(qw[1])) qw = qw.slice(1); // "גבינת פרמז'ן"
    const q = qw.map(stem);
    const raw = nameWords(matchName(cand));
    const nameStems = raw
      .filter((w) => !(wantsFrozen && FROZEN.test(w)))
      .map(stem)
      .filter((w) => !(DEFAULT_VARIETY.has(w) && WHITE_BY_DEFAULT.has(q[0]) && !q.includes(w)));
    if (!q.length || !nameStems.length) return -Infinity;
    let score = 0;
    let covered = 0;
    q.forEach((w) => {
      const idx = nameStems.findIndex((n) => wordMatches(n, w));
      if (idx >= 0) {
        covered += 1;
        score += 10 - Math.min(idx, 5);
      }
    });
    score += (covered / q.length) * 30;
    if (covered === q.length && wordMatches(nameStems[0], q[0])) score += 15;
    // exact: "בצל יבש" for "בצל", "עגבניה" for "עגבניות"
    if (nameStems.length === q.length && q.every((w, i) => wordMatches(nameStems[i], w))) score += 10;
    score -= Math.max(0, nameStems.length - q.length) * 2;
    // White is another variety unless it's the default: "ממרח שוקולד לבן".
    // (Yellow corn and green chili are just how stores describe the usual kind.)
    const plainQ = words(query);
    if (raw.some((w) => DEFAULT_VARIETY.has(w) && !plainQ.includes(w) && !WHITE_BY_DEFAULT.has(q[0]))) score -= 3;
    const queryText = words(query).join(' ');
    let frozenPenalized = false;
    raw.forEach((w) => {
      const bare = w.replace(/^ו(?=..)/, ''); // "חתוכה ומוקפאת"
      if (!(PENALIZED.includes(w) || PENALIZED.includes(bare)) || queryText.includes(bare)) return;
      if (FROZEN.test(bare)) {
        if (wantsFrozen || frozenPenalized) return; // once, even if both name and aisle say so
        frozenPenalized = true;
      }
      score -= 12;
    });
    if (wantsFrozen && isFrozen(cand)) score += 20;
    const nameText = words(cand.name).join(' ');
    OTHER_PRODUCTS.forEach((p) => {
      if (nameText.startsWith(words(p).join(' ')) && !queryText.includes(words(p).join(' '))) score -= 25;
    });
    // Store categories catch what names hide: "אורגנו בריאבוע" is in "תבלינים
    // קפואים", so matchName() adds "קפוא" and the penalty above applies.
    const category = String(cand.category || '');
    if (WRONG_AISLE.test(category)) score -= 15;
    const levels = category.split(' / ').map((x) => x.trim());
    const wantsDried = /(^| )(יבש|מיובש)/.test(queryText);
    const wantsFresh = /(^| )טרי/.test(queryText);
    const fresh = levels.some((x) => FRESH_AISLE.test(x)) || FRESH_NAME.test(nameText);
    // "צ'ילי טחון" is the spice, not a fresh chili pepper.
    const wantsGround = SPICES.has(allQ[0]) && allQ.some((w, i) => i > 0 && GROUND.test(w));
    if (fresh && !wantsFrozen) score += wantsDried || wantsGround ? -15 : wantsFresh ? 16 : 8;
    if (wantsGround && MEAT_NAME.test(nameText)) score -= 40;
    if (/(^| )חלק( |$)/.test(queryText) && /קראנץ|קרנצ|קראנצ/.test(nameText)) score -= 20; // smooth, not crunchy // "כמון טחון" is not "בשר טחון"
    if (/סלט/.test(category) && !/סלט/.test(queryText)) score -= 10; // "סלטי טחינה" for raw tahini
    // An aisle named for exactly what the recipe says: "טחינה אלארז" in "טחינה גולמית".
    const leaf = words(levels[levels.length - 1]).map(stem);
    if (allQ.length > 1 && allQ.every((w) => leaf.some((x) => wordMatches(x, stem(w))))) score += 8;
    if (wantsFresh && /תבלינ/.test(category)) score -= 15;
    if (DRIED_AISLE.test(category) && !/יבש|מיובש/.test(queryText)) score -= 12;
    if ((CANNED_AISLE.test(category) || CANNED_NAME.test(nameText)) && !CANNED_WORDS.test(queryText)) score -= 8;
    // "חמאת בוטנים" is not "חמאה": a construct form followed by another word
    // names a different product.
    const qRaw = words(query);
    const nRaw = nameWords(cand.name);
    nRaw.forEach((w, i) => {
      if (i + 1 < nRaw.length && w.endsWith('ת') && qRaw.some((x) => x.endsWith('ה') && x.slice(0, -1) === w.slice(0, -1)) && !qRaw.includes(nRaw[i + 1]))
        score -= 25;
    });
    // Self-Point stores name each product's generic family ("אורגנו").
    if (cand.family) {
      const fam = words(cand.family).map(stem);
      if (fam.length && fam.join(' ') === q.join(' ')) score += 12;
    }
    // Expensive by-weight items are usually loose spices or deli counters.
    if (cand.soldByWeight && cand.price > 40) score -= 10;
    if (kindConflict(query, cand.name)) score -= 20;
    if (!nearMatch(query, cand.name)) score -= 15; // shares only "גבינת" or "אבקת"
    if (meatConflict(query, cand.name)) score -= 40;
    if (drinkConflict(query, cand)) score -= 20;
    // Plain "בשר טחון" is beef: veal and turkey are other products.
    if (q[0] === 'בשר' && !kindsIn(allQ).length) {
      const nk = kindsIn(words(cand.name));
      if (nk.length && !nk.includes('בקר')) score -= 15;
    }
    if (isOtherProduct(query, cand.name)) score -= 25;
    if (isVariety(query, cand)) score -= 10;
    if (/אורגנ/.test(category) && !/אורגנ/.test(queryText)) score -= 12; // organic basmati for "אורז"
    // Plain "כרוב" is white cabbage.
    if (q[0] === 'כרוב' && q.length === 1 && raw.some((w) => /^(אדום|סגול)$/.test(w))) score -= 6;
    // "גבינה לבנה 9%" prefers the 9% one; "חמד16%" is how names glue it.
    (String(query).match(/\d+(?=%)/g) || []).forEach((num) => {
      if (new RegExp(`(^|[^0-9])${num}%`).test(cand.name)) score += 5;
    });
    if (!cand.inStock) score -= 100;
    return score;
  }

  function rank(query, candidates) {
    return candidates
      .map((c) => ({ c, s: scoreCandidate(query, c) }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.c);
  }

  // A store "has" an ingredient when an in-stock product covers every query word.
  function isGoodMatch(query, cand) {
    const category = String(cand && cand.category || '');
    if (!cand || !cand.inStock || NON_FOOD_AISLE.test(category) || NON_FOOD_NAME.test(words(cand.name).join(' '))) return false;
    if (kindConflict(query, cand.name) || meatConflict(query, cand.name) || isOtherProduct(query, cand.name) || drinkConflict(query, cand)) return false;
    // "הל טחון" is a spice: Turkish coffee with cardamom in the coffee aisle is not it.
    const qw = words(query);
    if (SPICES.has(qw[0]) && qw.some((w, i) => i > 0 && GROUND.test(w))) {
      if (category && !/תבלינ/.test(category)) return false;
      if (DRINK_NAME.test(words(cand.name).join(' '))) return false; // Shufersal has no aisles
      if (MEAT_NAME.test(words(cand.name).join(' '))) return false;
    }
    return coverage(query, matchName(cand)) === 1;
  }

  // Searches with the full query; if nothing in stock covers every word, also
  // tries shorter forms ("רסק עגבניות" -> "רסק") and ranks everything together.
  // "בצלים" -> "בצל", "עגבניות מרוסקות" -> "עגבנייה מרוסקה". Some store
  // searches find nothing for a plural that they find for the singular.
  const FINAL = { כ: 'ך', מ: 'ם', נ: 'ן', פ: 'ף', צ: 'ץ' };
  function singular(query) {
    return searchWords(query)
      .map((w) => (w.length > 4 && w.endsWith('ים') ? w.slice(0, -2) : w.length > 4 && w.endsWith('ות') ? w.slice(0, -2) + 'ה' : w))
      .map((w) => (w.length > 3 ? w.replace(/[כמנפצ]$/, (c) => FINAL[c]) : w)) // "חריפים" -> "חריף"
      .join(' ');
  }

  // Words to send to a store search. Unlike words(), keeps the geresh:
  // "ג'ינג'ר" finds fresh ginger, "גינגר" finds pickled ginger and tea.
  function searchWords(query) {
    return String(query || '')
      .replace(/[׳’‘`]/g, "'")
      .replace(/["״%]/g, '')
      .split(/[^0-9a-zA-Z֐-׿']+/)
      .map((w) => w.replace(/^'+|'+$/g, (m, i) => (i > 0 ? m : ''))) // keep a trailing geresh ("חוויאג'")
      .filter((w) => w && w !== "'");
  }

  async function searchWithFallback(query, searchFn) {
    // "טרי" / "יבש" only steer ranking; store searches do better without them.
    const qWords = searchWords(query).filter((w) => !/^(טרי|יבש)$/.test(w));
    let cands = await searchFn(qWords.join(' '));
    // Keep looking when the only good matches are a variety: "עגבניות" found
    // only cherry tomatoes, "עגבנייה" finds plain ones.
    const done = () => cands.some((c) => isGoodMatch(query, c) && !isVariety(query, c));
    if (!done()) {
      const variants = [singular(qWords.join(' '))];
      const SPELLINGS = { תימין: 'טימין', חנות: 'חאנות', גרגירי: 'גרעיני' }; // the stores' spellings
      if (qWords.some((w) => SPELLINGS[w])) variants.unshift(qWords.map((w) => SPELLINGS[w] || w).join(' '));
      // "גבינת פרמז'ן" -> "פרמז'ן", "עלי תרד בייבי" -> "תרד בייבי".
      if (qWords.length > 1 && GENERIC.has(words(qWords[0])[0]) && !FORMS.has(words(qWords[0])[0])) variants.push(qWords.slice(1).join(' '));
      if (qWords.length > 1) variants.push(qWords.slice(0, -1).join(' '), qWords[0]);
      const tried = new Set([qWords.join(' ')]);
      for (const q of variants) {
        if (!q || tried.has(q)) continue;
        tried.add(q);
        const more = await searchFn(q);
        const seen = new Set(cands.map((c) => c.code));
        cands = cands.concat(more.filter((c) => !seen.has(c.code)));
        if (done()) break;
      }
    }
    return rank(query, cands);
  }

  // Products that are never food, for stores whose search has no aisles.
  const NON_FOOD_NAME = /(^|\s)(סבון|שמפו|מרכך כביסה|אקונומיקה|נוזל כביסה|נוזל כלים|אבקת כביסה|מטהר|דאודורנט|משחת שיניים|קרם גוף|קרם ידיים|תחליב|מגבונים|טיטולים|חיתולים|נייר טואלט|שקיות אשפה|תחבושות|נוזל רצפות|מטליות|מטלית|ספוג|ספוגים|פורס)(\s|$)/;

  // What the store panel offers for one ingredient, in the store's order:
  // exact matches (the ones the comparison counts) first, then products
  // that share most of the words, as a "maybe". Never a product that only
  // shares a word like "אל" (ראס אל חנות -> soap), and never non-food.
  // good: whether the first offer is an exact match, i.e. the store "has" it.
  function offers(query, candidates, max = 6) {
    const food = (c) => !NON_FOOD_AISLE.test(String(c.category || '')) && !NON_FOOD_NAME.test(words(c.name).join(' '));
    const fits = (c) => !kindConflict(query, c.name) && !meatConflict(query, c.name) && !isOtherProduct(query, c.name) && !drinkConflict(query, c) && nearMatch(query, c.name);
    const good = candidates.filter((c) => isGoodMatch(query, c));
    const maybe = candidates.filter((c) => !good.includes(c) && food(c) && fits(c) && coverage(query, matchName(c)) >= 0.5);
    return { good: good.length > 0, list: good.concat(maybe).slice(0, max) };
  }

  const api = { offers, kindConflict, meatConflict, nearMatch, isVariety, words, searchWords, stem, singular, coverage, matchName, scoreCandidate, rank, isGoodMatch, searchWithFallback };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.RecipeCart = root.RecipeCart || {};
    root.RecipeCart.match = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
