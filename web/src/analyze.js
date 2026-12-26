/* analyze.js: reads source files and works out structure. No AI, no guessing beyond the rules below.
   parseFile()  -> tokens, declarations and colour spans for one file
   buildModel() -> links between files, layers, screens, navigation */
const Analyze = (() => {
  const LAYERS = ['presentation', 'domain', 'data', 'app', 'other', 'test'];
  const KW = /^(abstract|actual|annotation|as|associatedtype|async|await|break|by|case|catch|class|companion|const|constructor|continue|crossinline|data|default|defer|deinit|didSet|do|dynamic|else|enum|expect|extension|external|false|fileprivate|final|finally|for|fun|func|get|guard|if|import|in|infix|init|inline|inner|inout|interface|internal|is|lateinit|lazy|let|mutating|nil|noinline|null|object|open|operator|out|override|package|private|protected|protocol|public|reified|repeat|rethrows|return|sealed|self|set|some|any|static|struct|subscript|super|suspend|switch|tailrec|this|throw|throws|true|try|typealias|val|value|var|vararg|weak|when|where|while|willSet)$/;
  const DECL = { class_declaration: 1, object_declaration: 1, function_declaration: 1, property_declaration: 1, type_alias: 1, protocol_declaration: 1, companion_object: 1, typealias_declaration: 1 };
  const isId = t => t === 'identifier' || t === 'simple_identifier' || t === 'type_identifier';

  /* ---------- one file ---------- */
  function parseFile(path, text, tree) {
    const f = { path, name: path.split('/').pop(), text, ext: path.split('.').pop().toLowerCase(), pkg: '', imports: [], decls: [], toks: [], spans: [] };
    if (tree) walk(f, tree); else f.spans = genericSpans(text, f.ext);
    const ls = [0]; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) ls.push(i + 1);
    f.lineStart = ls; f.lines = ls.length;
    for (const d of f.decls) { d.line = lineOf(ls, d.s); d.endLine = lineOf(ls, d.e); }
    return f;
  }
  function lineOf(ls, pos) { let a = 0, b = ls.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (ls[m] <= pos) a = m; else b = m - 1; } return a; }

  function walk(f, tree) {
    const c = tree.walk(), src = f.text, stack = [], open = [];
    let imp = null, down = true;
    for (;;) {
      if (down) {
        const type = c.nodeType, s = c.startIndex, e = c.endIndex;
        if (DECL[type]) {
          while (open.length && open[open.length - 1].e <= s) open.pop();
          const d = { kind: type, name: '', s, e, t0: f.toks.length, t1: 0, anns: [], mods: [], supers: [], parent: open[open.length - 1] || null, kw: '' };
          open.push(d); f.decls.push(d);
        }
        if (type === 'import_header' || type === 'import' && c.nodeIsNamed || type === 'import_declaration') imp = { segs: [], alias: '', star: false, line: 0 };
        const str = /string_literal|string_content|str_text|character_literal/.test(type);
        const comment = /comment/.test(type);
        if (comment || !c.gotoFirstChild()) {
          if (e > s) leaf(type, s, e, str, comment, c.nodeIsNamed);
          down = false; continue;
        }
        stack.push(type); continue;
      }
      if (c.gotoNextSibling()) { down = true; continue; }
      if (!c.gotoParent()) break;
      stack.pop();
    }
    c.delete();
    for (const d of f.decls) d.t1 = lowerTok(f.toks, d.e);
    f.decls = f.decls.filter(d => d.name);
    if (f.ext !== 'swift' && (tree.rootNode.hasError || tree.rootNode.children.some(n => n.type === 'annotated_expression'))) recover(f); // the grammar reads some "@A @B private fun" as an expression

    function leaf(type, s, e, str, comment, named) {
      while (open.length && open[open.length - 1].e <= s) open.pop();
      const p = stack[stack.length - 1] || '', gp = stack[stack.length - 2] || '';
      const txt = comment ? '' : src.slice(s, e);
      if (comment) { f.spans.push(s, e, 'c'); return; }
      if (str || (/string|str_/.test(p) && !isId(type) && !named)) { f.spans.push(s, e, 's'); f.toks.push({ x: '"', v: txt, s, e, str: 1 }); return; }
      const d = open[open.length - 1];
      const id = isId(type);
      if (imp && stack.some(t => t === 'import_header' || t === 'import' || t === 'import_declaration')) {
        if (id) { if (imp.asNext) imp.alias = txt; else imp.segs.push(txt); }
        else if (txt === 'as') imp.asNext = 1; else if (txt === '*') imp.star = true;
        if (!f.imports.includes(imp)) f.imports.push(imp);
        f.spans.push(s, e, /^(import|as)$/.test(txt) ? 'k' : 'i'); return;
      }
      if (stack.includes('package_header')) { if (id) f.pkg += (f.pkg ? '.' : '') + txt; f.spans.push(s, e, txt === 'package' ? 'k' : 'i'); return; }
      const inAnn = stack.lastIndexOf('annotation') >= 0 || stack.lastIndexOf('attribute') >= 0 || type === '@';
      const tok = { x: txt, s, e, id, p };
      if (id && KW.test(txt) && type !== 'type_identifier') tok.id = !/^(this|super|null|true|false|self)$/.test(txt);
      f.toks.push(tok);
      if (d) {
        const mi = stack.lastIndexOf('modifiers'), di = stack.lastIndexOf(d.kind);
        if (mi > di && mi === di + 1) {
          if (inAnn && id) { if (/user_type/.test(p) || p === 'annotation') d.anns.push(txt); }
          else if (!inAnn && txt !== '@') d.mods.push(txt);
        }
        if (!d.name && id && (p === d.kind || (d.kind === 'property_declaration' && (p === 'variable_declaration' || p === 'pattern' || p === 'value_binding_pattern')))) { d.name = txt; tok.decl = 1; }
        if (!d.kw && p === d.kind && /^(class|struct|enum|interface|object|extension|actor|protocol|fun|func)$/.test(txt)) d.kw = txt;
        if (id && di >= 0 && stack.lastIndexOf('type_arguments') < di && !stack.slice(di).includes('value_arguments')) {
          const sup = Math.max(stack.lastIndexOf('delegation_specifier'), stack.lastIndexOf('inheritance_specifier'));
          if (sup > di) d.supers.push(txt);
        }
      }
      // colour
      let k = '';
      const misread = id && (txt === 'fun' && f.ext !== 'swift' || /^(private|internal|public|suspend|inline)$/.test(txt) && /^\s+(private|internal|public|suspend|inline|fun)\s/.test(src.slice(e, e + 24)));
      if (misread) k = 'k';
      else if (inAnn && (id || txt === '@')) k = 'a';
      else if (!id && /^[a-z!?]+$/i.test(txt) && KW.test(txt.replace(/[?!]/g, ''))) k = 'k';
      else if (/^(this|super|null|true|false|self|nil)$/.test(txt)) k = 'k';
      else if (/number|integer|real|float|hex|long|bin_literal|boolean/.test(type)) k = 'n';
      else if (/interpolat/.test(p) && !id) k = 'k';
      else if (id) {
        if (tok.decl && /function/.test(d.kind)) k = 'f';
        else if (tok.decl && /class|object|protocol|alias/.test(d.kind)) k = 't';
        else if (/user_type/.test(p) || type === 'type_identifier') k = 't';
        else if (src[e] === '(' || (/^\s*\{/.test(src.slice(e, e + 3)) && p === 'call_expression')) k = /^[A-Z]/.test(txt) ? 'C' : 'f';
        else if (/^[A-Z]/.test(txt)) k = 't';
        else if (src[s - 1] === '.' ) k = 'p';
        else if (tok.decl) k = 'p';
      }
      if (k) f.spans.push(s, e, k);
    }
  }
  function lowerTok(toks, pos) { let a = 0, b = toks.length; while (a < b) { const m = (a + b) >> 1; if (toks[m].s < pos) a = m + 1; else b = m; } return a; }

  // very new syntax can confuse the parser: find top-level declarations it missed by matching braces
  function recover(f) {
    const T = f.toks; let depth = 0, from = 0;
    for (let i = 0; i < T.length; i++) {
      const x = T[i].x;
      if (x === '{' || x === '(') { depth++; continue; } if (x === '}' || x === ')') { depth--; if (depth <= 0) { depth = 0; if (x === '}') from = i + 1; } continue; }
      if (depth || !/^(class|interface|object|fun)$/.test(x)) continue;
      let k = i + 1; if (T[k]?.x === '<') while (T[k] && T[k++].x !== '>');
      if (x === 'fun') { let g = 0, q = k; for (; T[q] && q < k + 40 && !(T[q].x === '(' && !g); q++) { if (T[q].x === '<') g++; else if (T[q].x === '>') g--; else if (/^[{=]$/.test(T[q].x)) break; } if (T[q]?.x === '(' && T[q - 1]?.id) k = q - 1; } // the name is the last word before "(", after any receiver type
      if (!T[k]?.id) continue; const name = T[k].x, at = T[i].s;
      let e = k + 1; while (e < T.length && !/^([{=(]|class|interface|object|fun|val)$/.test(T[e].x)) e++; if (T[e]?.x === '(') e = match(T, e) + 1;
      let n = 0; while (e < T.length && T[e].x !== '{') { if (/^(class|interface|object|fun|val)$/.test(T[e].x)) { n = 1; break; } e++; }
      if (n) for (e--; e > k;) { // no body: stop before the next declaration's annotations and modifiers
        if (KW.test(T[e].x)) e--; else if (T[e - 1].x === '@') e -= 2; else if (T[e].x === ')') { let q = e, g = 0; do { if (T[q].x === ')') g++; else if (T[q].x === '(') g--; q--; } while (g && q > k); if (q > k && T[q - 1].x === '@') e = q - 2; else break; } else break;
      }
      const end = n ? e : T[e] ? match(T, e) : T.length - 1;
      if (f.decls.some(d => !d.parent && d.name === name && Math.abs(d.s - at) < 400)) { i = k; continue; }
      const prev = Math.max(0, ...f.decls.filter(d => !d.parent && d.e <= at).map(d => d.e)); if (prev) from = Math.max(from, lowerTok(T, prev));
      const d = { kind: x === 'fun' ? 'function_declaration' : x === 'object' ? 'object_declaration' : 'class_declaration', kw: x, name, s: T[from] && from <= i ? T[from].s : at, e: T[end] ? T[end].e : f.text.length, t0: Math.min(from, i), t1: end + 1, anns: [], mods: [], supers: [], parent: null };
      for (let q = d.t0; q < i; q++) if (T[q].x === '@') d.anns.push(T[q + 1]?.x); else if (KW.test(T[q].x) && T[q].x !== 'value') d.mods.push(T[q].x);
      T[k].decl = 1; f.decls = f.decls.filter(o => !(o.s >= d.s && o.e <= d.e && !o.parent)); for (const o of f.decls) if (!o.parent && o.s >= d.s && o.e <= d.e) o.parent = d;
      f.decls.push(d); i = end; from = end + 1;
    }
    f.decls.sort((a, b) => a.s - b.s);
  }
  // Kotlin 2.3 "field = ..." after a property; same length, so positions stay right
  const prep = t => t.replace(/^([ \t]*(?:[a-z]+ )*va[lr] [^\n]*\n[ \t]+)field =/gm, '$1get() =').replace(/^([ \t]*va[lr] )\[([^\]\n]*)\](?= *=)/gm, '$1($2)'); // and "val [a, b] ="

  function genericSpans(text, ext) {
    const out = [];
    const xml = ext === 'xml' || ext === 'plist' || ext === 'html', hash = /^(toml|properties|yml|yaml|pro|sh)$/.test(ext);
    const re = xml ? /(<!--[\s\S]*?-->)|("[^"\n]*")|(<\/?[\w:.-]+|\/?>)|([\w:.-]+)(?==)/g
      : hash ? /(#[^\n]*)|("(?:[^"\\\n]|\\.)*"|'[^'\n]*')|(\[[^\]\n]*\]|\b(?:true|false)\b)|^[ \t]*([\w.-]+)(?=\s*[=:])/gm
      : ext === 'md' ? /(^>[^\n]*)|(`[^`\n]*`)|(^#+[^\n]*)|(\[[^\]\n]*\])/gm
      : ext === 'json' ? /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"(?!\s*:))|(\b(?:true|false|null)\b)|("(?:[^"\\\n]|\\.)*")/g
      : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(\b(?:abstract|boolean|break|case|catch|class|const|continue|def|default|do|double|else|enum|export|extends|final|finally|float|for|function|if|implements|import|int|interface|let|long|new|null|package|private|protected|public|return|static|super|switch|this|throw|throws|try|var|void|while|true|false)\b)|(\b[A-Z]\w*)/g;
    for (let m; (m = re.exec(text));) { if (!m[0]) { re.lastIndex++; continue; } const g = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'k' : 't'; const v = m[1] || m[2] || m[3] || m[4]; const s = m.index + m[0].lastIndexOf(v); out.push(s, s + v.length, g); }
    return out;
  }

  /* ---------- layers ---------- */
  const TESTP = /(^|\/)(test|tests|androidTest|testing|[a-z][A-Za-z0-9]*Test|[\w-]*-tests?|[\w-]*-testing|uiTests?)(\/|$)/;
  function layerOf(f) {
    const p = f.path, n = f.name.replace(/\.\w+$/, ''), dir = p.slice(0, -f.name.length).toLowerCase(), has = re => re.test(dir);
    if (TESTP.test(p.slice(0, -f.name.length)) || /(Test|Tests|Spec)$/.test(n)) return 'test';
    if (!/^(kt|swift|java)$/.test(f.ext)) return 'other';
    if (/(^|\/)buildsrc|build-logic|convention/.test(dir)) return 'other';
    if (f.decls.some(d => isViewDecl(d, f) || VMRE.test(d.name) && !d.parent && /class/.test(d.kind))) return 'presentation';
    if (/(ViewModel|UiState|ViewState|UiEvent|UiAction|UiEffect|UiModel|Screen|Theme|Typography|Colors?)$/.test(n)) return 'presentation';
    if (/(Module|Modules|Koin|AppGraph|Component|Application|AppDelegate|MainActivity)$/.test(n) || has(/\/(di|injection|koin)\//)) return 'app';
    if (/(RepositoryImpl|RepoImpl|DataSource|Dto|Dtos|Api|ApiClient|Client|Service|ServiceImpl|Dao|Database|Entity|Mapper|Mappers|Response|Request|Storage|Preferences|Settings|Cache)$/.test(n)) return 'data';
    if (/(UseCase|Interactor|Repository|Repo)$/.test(n)) return 'domain';
    if (has(/\/(presentation|ui|screens?|components?|composables?|views?|theme|designsystem|navigation|viewmodels?|widgets?)\//)) return 'presentation';
    if (has(/\/(data|remote|local|network|networking|api|dto|db|database|datasource|storage|datastore|persistence|cache|repository|repositories)\//)) return 'data';
    if (has(/\/(domain|usecases?|models?|entity|entities)\//)) return 'domain';
    if (has(/\/(app|core|common|util|utils|platform|navigation)\//)) return 'app';
    return 'app';
  }
  const VMRE = /(ViewModel|Presenter|ScreenModel|StateHolder|Reducer)$/;
  const STRE = /\w(UiState|ViewState|ScreenState|State|UiModel)$/;
  const EVRE = /\w(UiEvent|UiAction|UiEffect|ViewEvent|Event|Action|Intent|Effect|SideEffect|Contract|Command)$/;
  const isComposable = d => d.kind === 'function_declaration' && d.anns.includes('Composable');
  const isPreview = d => d.anns.some(a => /Preview/.test(a) && !/PreviewParameter/.test(a));
  const isSwiftView = (d, f) => f.ext === 'swift' && d.kind === 'class_declaration' && /struct|class/.test(d.kw) && d.supers.some(x => x === 'View' || /^UIView(Controller)?Representable$/.test(x));
  const isViewDecl = (d, f) => !d.parent && /^[A-Z]/.test(d.name) && ((isComposable(d) && !isPreview(d)) || isSwiftView(d, f));
  const base = n => n.replace(/(Screen|Page|View|Route|Destination|ViewModel|Presenter|ScreenModel|StateHolder|Reducer|Content|Root)+$/, '') || n;

  /* ---------- the whole project ---------- */
  function buildModel(files) {
    const byPath = new Map(files.map(f => [f.path, f]));
    for (const f of files) { f.layer = layerOf(f); f.out = new Map(); f.in = new Map(); f.defAt = new Map(); }
    const code = files.filter(f => f.toks.length);

    // 1. index every top-level name (and Outer.Inner)
    const pkgs = new Map(), swift = new Map(), kotlinTypes = new Map(), fq = new Map();
    const put = (m, k, v) => { const a = m.get(k); a ? a.push(v) : m.set(k, [v]); };
    for (const f of code) for (const d of f.decls) {
      d.file = f; d.path = d.parent && d.parent.path ? d.parent.path + '.' + d.name : d.name;
      if (f.ext === 'swift') { if (!d.parent && d.kw !== 'extension' && !/property/.test(d.kind)) put(swift, d.name, d); continue; }
      if (/function|property/.test(d.kind) && d.parent) continue;
      put(fq, f.pkg + '.' + d.path, d);
      if (!d.parent) {
        let m = pkgs.get(f.pkg); if (!m) pkgs.set(f.pkg, m = new Map()); put(m, d.name, d);
        if (/^[A-Z]/.test(d.name) && !/function|property/.test(d.kind)) put(kotlinTypes, d.name, d);
      }
    }
    // 2. resolve every identifier to the declaration it names
    const pick = (ds, f, isImport) => {
      if (!ds) return null;
      const own = ds.filter(d => d.file === f); if (own.length) return own[0];
      const vis = ds.filter(d => !d.mods.includes('private') || isImport); if (!vis.length) return null;
      return vis.find(d => d.mods.includes('expect')) || vis.find(d => d.file.layer !== 'test') || vis[0];
    };
    for (const f of code) {
      const imp = new Map(), stars = [];
      for (const i of f.imports) {
        const p = i.segs.join('.'); if (i.star) { stars.push(p); continue; }
        let hit = null, segs = i.segs.slice();
        for (let k = 0; k < 3 && segs.length && !hit; k++, segs.pop()) hit = pick(fq.get(segs.join('.')), f, true);
        imp.set(i.alias || i.segs[i.segs.length - 1], hit);
      }
      const mine = pkgs.get(f.pkg) || new Map();
      for (let k = 0; k < f.toks.length; k++) {
        const t = f.toks[k]; if (!t.id || t.decl) continue;
        const nx = f.toks[k + 1]?.x, pv = f.toks[k - 1]?.x, up = /^[A-Z]/.test(t.x);
        let d = null;
        if (f.ext === 'swift') {
          if (!up || pv === '.' && !(kotlinTypes.has(t.x) && /^[a-z]|^Shared/.test(f.toks[k - 2]?.x || ''))) continue;
          d = pick(swift.get(t.x), f) || (kotlinTypes.get(t.x) || kotlinTypes.get(t.x.replace(/Kt$/, '')) || [])[0] || null;
        } else {
          if (nx === '=' && f.toks[k + 2]?.x !== '=' && (pv === '(' || pv === ',')) continue;      // named argument
          if (nx === ':' && !up) continue;
          if (imp.has(t.x)) d = imp.get(t.x);
          else if (up ? pv !== '.' : (nx === '(' || nx === '{' || nx === '<' || pv === '::')) {
            d = pick(mine.get(t.x), f);
            for (let s = 0; !d && s < stars.length; s++) d = pick(pkgs.get(stars[s])?.get(t.x), f) || pick(fq.get(stars[s] + '.' + t.x), f);
          }
        }
        if (!d) continue;
        t.d = d; f.defAt.set(t.s, d);
        if (d.file !== f) { f.out.set(d.file, (f.out.get(d.file) || 0) + 1); d.file.in.set(f, (d.file.in.get(f) || 0) + 1); }
      }
    }
    // 3. expect / actual pairs
    const pairs = [];
    for (const ds of fq.values()) {
      const e = ds.find(d => d.mods.includes('expect')); if (!e) continue;
      for (const a of ds) if (a.mods.includes('actual') && a.file !== e.file) { pairs.push([e.file, a.file]); (e.file.actuals ||= new Set()).add(a.file); (a.file.expects ||= new Set()).add(e.file); }
    }
    const ui = findScreens(code, byPath);
    return { files, byPath, pairs, ...ui, linkCount: files.reduce((n, f) => n + f.out.size, 0) };
  }

  /* ---------- screens, their companions, navigation ---------- */
  const REG = /^(composable|entry|dialog|bottomSheet|scene|animatedComposable|slideComposable|fadeComposable|screen|addEntry|\w+Composable)$/;
  const NAV = /^(navigate\w*|push\w*|replace\w*|add|set|activate|bringToFront|goTo\w*|open\w*|show\w*|launch\w*|select\w*|switchTab|switchTo\w*|onNavigate\w*)$/;
  const close = { '(': ')', '{': '}', '[': ']' };
  function match(T, i) { const o = T[i].x, c = close[o]; let n = 0; for (let k = i; k < T.length; k++) { if (T[k].x === o) n++; else if (T[k].x === c && --n === 0) return k; } return T.length - 1; }
  function callAt(T, i) { // name [<types>] [(args)] [{ lambda }]
    let j = i + 1, types = null, args = null, lam = null;
    if (T[j]?.x === '<') { let k = j, n = 0; for (; k < T.length && k < j + 24; k++) { const x = T[k].x; if (x === '<') n++; else if (x === '>') { if (--n === 0) break; } else if (!T[k].id && !/^[.,?*]$/.test(x)) return null; } if (n !== 0) return null; types = [j + 1, k]; j = k + 1; }
    if (T[j]?.x === '(') { const k = match(T, j); args = [j + 1, k]; j = k + 1; }
    if (T[j]?.x === '{') { const k = match(T, j); lam = [j + 1, k]; j = k + 1; }
    return args || lam ? { i, types, args, lam, end: j } : null;
  }
  function keyAt(T, a, b) { // route key: "event/{id}", EventRoute(id), Screen.Event.route, Routes.EVENT
    while (a < b && (T[a].x === '(' || T[a].x === 'route' && T[a + 1]?.x === '=' )) a += T[a].x === '(' ? 1 : 2;
    if (a < b && T[a].id && /^[a-z]/.test(T[a].x) && T[a + 1]?.x === '=' ) a += 2;
    if (a >= b) return '';
    if (T[a].str || /^"/.test(T[a].x)) {
      for (let k = a; k < b && k < a + 6; k++) {
        if (T[k].id) return keyAt(T, k, b);
        if (T[k].str) { const v = T[k].v.replace(/"/g, '').split(/[/?{$]/)[0]; if (v) return '"' + v; }
      }
      return '';
    }
    if (!T[a].id) return '';
    const segs = [T[a].x]; let k = a + 1; while (T[k]?.x === '.' && T[k + 1]?.id) { segs.push(T[k + 1].x); k += 2; }
    while (segs.length > 1 && /^[a-z]/.test(segs[segs.length - 1])) segs.pop();
    if (!/^[A-Z]/.test(segs[segs.length - 1])) return '';
    return segs.slice(-2).join('.');
  }
  const sameKey = (a, b) => a === b || (a[0] !== '"' && b[0] !== '"' && (a.includes('.') !== b.includes('.')) && a.split('.').pop() === b.split('.').pop());

  function findScreens(code) {
    const live = code.filter(f => f.layer !== 'test');
    const views = []; for (const f of live) for (const d of f.decls) if (isViewDecl(d, f)) { d.view = true; views.push(d); }
    const previews = []; for (const f of live) for (const d of f.decls) if (isComposable(d) && isPreview(d)) {
      const shows = new Set(); for (let k = d.t0; k < d.t1; k++) { const t = f.toks[k]; if (t.d && t.d.view) shows.add(t.d); } previews.push({ d, shows });
    }
    const named = d => /(Screen|Page)$/.test(d.name) && !d.mods.includes('private');

    // registrations: composable<Route> { XScreen() }, entry<Route> { }, Route.X -> XScreen()
    const regs = [], regFns = new Map();
    const firstView = (f, a, b) => { // the outermost view drawn here; views named inside navigate(...) don't count
      const T = f.toks; let depth = 0, best = null;
      for (let k = a; k < b; k++) {
        const x = T[k].x; if (x === '(' || x === '{') depth++; else if (x === ')' || x === '}') depth--;
        if (k > a && T[k].id && NAV.test(x) && T[k + 1]?.x === '(') { k = match(T, k + 1); continue; }
        const d = T[k].d; if (!d?.view || !/^[({<]$/.test(T[k + 1]?.x || '')) continue;
        const score = depth + (/(Screen|Page|Route|View)$/.test(d.name) ? 0 : 100) - (/(Theme|Scaffold|Provider|Surface|Box|Wrapper|Background)$/.test(d.name) ? -200 : 0);
        if (!best || score < best.score) best = { d, score };
      }
      return best && best.d;
    };
    for (const f of live) {
      const T = f.toks;
      for (let i = 0; i < T.length; i++) {
        if (T[i].id && REG.test(T[i].x) && !T[i].decl) {
          const c = callAt(T, i); if (!c || !(c.lam || c.args)) continue;
          const key = c.types ? keyAt(T, ...c.types) : c.args ? keyAt(T, ...c.args) : ''; if (!key) continue;
          const v = firstView(f, i + 1, c.end); if (v) regs.push({ f, key, a: i, b: c.end, v });
        } else if (T[i].x === '->') {
          let k = i - 1; if (T[k]?.x === ')') { let n = 0; for (; k > 0; k--) { if (T[k].x === ')') n++; else if (T[k].x === '(' && --n === 0) break; } k--; }
          let a = k; while (a > 1 && T[a].id && T[a - 1].x === '.') a -= 2;
          if (!T[a]?.id || !/^[A-Z]/.test(T[k].x)) continue;
          const key = keyAt(T, a, i); if (!key) continue;
          let b; if (T[i + 1]?.x === '{') b = match(T, i + 1); else { let q = i + 1; while (T[q]?.id && T[q + 1]?.x === '.') q += 2; const c = T[q]?.id ? callAt(T, q) : null; if (!c) continue; b = c.end; }
          const v = firstView(f, i + 1, b); if (v && (named(v) || f.ext === 'swift' || /View$/.test(v.name))) regs.push({ f, key, a: i, b, v });
        }
      }
      for (const d of f.decls) if (d.kind === 'function_declaration' && !isComposable(d)) { const inside = regs.filter(r => r.f === f && r.a > d.t0 && r.b <= d.t1); if (inside.length === 1) regFns.set(d.name, inside[0]); }
    }
    // a "Route" wrapper that only calls the real screen counts as that screen
    const alias = d => { if (!/Route$/.test(d.name)) return d; for (let k = d.t0; k < d.t1; k++) { const x = d.file.toks[k].d; if (x?.view && x !== d && named(x)) return x; } return d; };
    const bundles = [], ofView = new Map();
    const addScreen = d => {
      if (ofView.has(d)) return ofView.get(d);
      const b0 = base(d.name), sw = d.file.ext === 'swift';
      let b = bundles.find(b => b.base === b0 && (b.screens.some(s => s.file === d.file || s.file.pkg === d.file.pkg && !sw && s.file.ext !== 'swift') || (b.screens.every(s => (s.file.ext === 'swift') !== sw))));
      if (!b) bundles.push(b = { id: 'b' + bundles.length, base: b0, name: '', screens: [], vms: [], states: [], events: [], parts: [], data: [], to: new Map(), from: new Map(), keys: new Set(), start: false, images: [], scopes: [] });
      if (!b.screens.some(s => s.file === d.file && s.name === d.name)) b.screens.push(d);
      ofView.set(d, b); return b;
    };
    for (const r of regs) { r.v = alias(r.v); r.b0 = addScreen(r.v); r.b0.keys.add(r.key); r.b0.scopes.push(r); }
    for (const d of views) if (named(d)) { const real = alias(d); const b = addScreen(real); if (real !== d) ofView.set(d, b); }
    for (const d of views) if (/Route$/.test(d.name) && alias(d) !== d) ofView.set(d, addScreen(alias(d)));
    // Voyager-style: class XScreen : Screen { @Composable Content() }
    for (const f of live) for (const d of f.decls) if (!d.parent && /class|object/.test(d.kind) && d.supers.includes('Screen') && /Screen$/.test(d.name) && f.decls.some(x => x.parent === d && x.name === 'Content')) { d.view = true; addScreen(d); }
    const vms = []; for (const f of live) for (const d of f.decls) if (!d.parent && VMRE.test(d.name) && /class/.test(d.kind)) vms.push(d);
    // SwiftUI views: a view that owns a view model, or that matches a known screen or view model by name
    for (const d of views) if (d.file.ext === 'swift' && !ofView.has(d) && /View$/.test(d.name)) {
      const b0 = base(d.name); let own = false; for (let k = d.t0; k < d.t1; k++) if (VMRE.test(d.file.toks[k].x)) own = true;
      if (own || vms.some(v => base(v.name) === b0) || bundles.some(b => b.base === b0)) addScreen(d);
    }

    // companions
    const refsIn = (f, a, b, out) => { for (let k = a; k < b; k++) { const d = f.toks[k].d; if (d) out.add(d); } return out; };
    const top = d => { while (d.parent) d = d.parent; return d; };
    const uniq = a => [...new Set(a)];
    for (const b of bundles) {
      const refs = new Set(), names = new Set();
      for (const s of b.screens) { refsIn(s.file, s.t0, s.t1, refs); for (const d of s.file.decls) if (d !== s && d.name === s.name && d.view) refsIn(s.file, d.t0, d.t1, refs); for (let k = s.t0; k < s.t1; k++) if (s.file.toks[k].id) names.add(s.file.toks[k].x); }
      for (const [v, x] of ofView) if (x === b && !b.screens.includes(v)) refsIn(v.file, v.t0, v.t1, refs);
      for (const r of b.scopes) { const tmp = refsIn(r.f, r.a, r.b, new Set()); for (const d of tmp) if (VMRE.test(d.name)) refs.add(d); }
      let vm = uniq([...refs].map(top).filter(d => vms.includes(d)));
      if (!vm.length) vm = vms.filter(v => names.has(v.name) || base(v.name) === b.base && (vms.filter(x => base(x.name) === b.base).length === 1 || b.screens.some(s => s.file.pkg === v.file.pkg)));
      const exact = vm.filter(v => base(v.name) === b.base); b.vms = exact.length ? [...exact, ...vm.filter(v => !exact.includes(v))].slice(0, 3) : vm.slice(0, 3);
      const near = new Set(refs); for (const v of b.vms) refsIn(v.file, v.t0, v.t1, near);
      for (const s of b.screens) refsIn(s.file, s.t0, s.t1, near);
      const types = uniq([...near].map(top)).filter(d => !/function|property/.test(d.kind) && !VMRE.test(d.name) && d.file.layer !== 'data' && !/Screen$/.test(d.name));
      for (const v of b.vms) for (const d of v.file.decls) if (!d.parent && !types.includes(d)) types.push(d);
      const t2 = types.filter(d => /class|object|alias/.test(d.kind));
      b.states = t2.filter(d => STRE.test(d.name)); b.events = t2.filter(d => EVRE.test(d.name) && !STRE.test(d.name));
      b.data = uniq(b.vms.flatMap(v => [...refsIn(v.file, v.t0, v.t1, new Set())].map(top)).concat([...refs].map(top))).filter(d => /class|object/.test(d.kind) && (d.file.layer === 'data' || d.file.layer === 'domain') && /(UseCase|Interactor|Repository|Repo|Service|Api|Client|DataSource|Dao|Storage|RepositoryImpl)$/.test(d.name));
    }
    // a state used by many screens is shared, keep it only where the names match
    const used = new Map(); for (const b of bundles) for (const d of [...b.states, ...b.events]) used.set(d, (used.get(d) || 0) + 1);
    const keep = b => d => used.get(d) <= 2 || d.name.startsWith(b.base);
    for (const b of bundles) { b.states = b.states.filter(keep(b)); b.events = b.events.filter(keep(b)); }

    // views used by one screen belong to it; views used by several are shared
    const uses = new Map();
    const childViews = d => { if (d.kids) return d.kids; const s = refsIn(d.file, d.t0, d.t1, new Set()); return d.kids = [...s].filter(x => x.view && x !== d); };
    const all = b => views.filter(v => ofView.get(v) === b || b.screens.some(s => s.file === v.file && s.name === v.name));
    for (const b of bundles) { const seen = new Set(all(b)), q = [...seen]; while (q.length) for (const c of childViews(q.pop())) if (!seen.has(c) && !ofView.has(c)) { seen.add(c); q.push(c); } for (const d of seen) if (!ofView.has(d)) { let s = uses.get(d); if (!s) uses.set(d, s = new Set()); s.add(b); } }
    const sharedF = new Map();
    for (const [d, bs] of uses) {
      const one = bs.size === 1 ? [...bs][0] : null;
      if (one) { if (!one.screens.some(s => s.file === d.file) && !one.parts.some(p => p.file === d.file)) one.parts.push(d); }
      else if (!bundles.some(b => b.screens.some(s => s.file === d.file))) { let s = sharedF.get(d.file); if (!s) sharedF.set(d.file, s = { d, users: new Set() }); bs.forEach(b => s.users.add(b)); }
    }
    for (const b of bundles) b.parts = b.parts.filter(p => !sharedF.has(p.file));
    const loose = new Map(); for (const d of views) if (!ofView.has(d) && !uses.has(d) && !sharedF.has(d.file) && !bundles.some(b => b.screens.some(s => s.file === d.file) || b.parts.some(p => p.file === d.file))) if (!loose.has(d.file)) loose.set(d.file, { d, users: new Set() });

    navigation(live, bundles, regs, regFns, ofView);
    // names: use the plain word, add the folder when two screens share one
    const cnt = {}; for (const b of bundles) cnt[b.base] = (cnt[b.base] || 0) + 1;
    for (const b of bundles) { const words = b.base.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2'); b.name = words; if (cnt[b.base] > 1) b.name += ' (' + (b.screens[0].file.pkg.split('.').pop() || b.screens[0].file.path.split('/').slice(-2)[0]) + ')'; }
    for (const b of bundles) b.id = b.base + '@' + b.screens[0].file.path;
    return { bundles, shared: [...sharedF.values()].sort((a, b) => b.users.size - a.users.size), loose: [...loose.values()], previews, viewBundle: ofView };
  }

  function navigation(live, bundles, regs, regFns, ofView) {
    const keyTo = k => { const r = regs.find(r => r.key === k) || regs.find(r => sameKey(r.key, k)); return r ? r.b0 : null; };
    const link = (a, b, why) => { if (!a || !b || a === b) return; if (!a.to.has(b)) a.to.set(b, why); if (!b.from.has(a)) b.from.set(a, why); };
    const fileOwner = new Map();
    for (const b of bundles) for (const d of [...b.screens, ...b.vms, ...b.parts]) { let s = fileOwner.get(d.file); if (!s) fileOwner.set(d.file, s = []); s.push([d, b]); }
    const ownerAt = (f, k) => { const o = fileOwner.get(f); if (!o) return []; const hit = o.filter(([d]) => k >= d.t0 && k < d.t1); return [...new Set((hit.length ? hit : new Set(o.map(x => x[1])).size === 1 ? o : []).map(x => x[1]))]; };
    const helpers = new Map();
    for (let pass = 0; pass < 3; pass++) for (const f of live) {
      const T = f.toks, here = regs.filter(r => r.f === f);
      const outer = []; for (let i = 0; i < T.length; i++) if (T[i].id && !T[i].decl && regFns.has(T[i].x)) { const c = callAt(T, i); if (c) outer.push({ a: i, b: c.end, b0: regFns.get(T[i].x).b0 }); }
      const scopes = [...here, ...outer];
      for (let i = 0; i < T.length; i++) {
        if (!T[i].id || T[i].decl) continue;
        const x = T[i].x; let targets = [];
        if (/^(start(Destination|Route|Screen)|(primary)?topLevel\w*|initial(Route|Screen|Configuration))$/i.test(x) && T[i + 1]?.x === '=') {
          for (let k = i + 2, n = 0; k < i + 50 && k < T.length; k++) {
            const y = T[k].x; if (y === '(' || y === '{') n++; else if (y === ')' || y === '}') { if (--n < 0) break; } else if (y === ',' && !n || /^(val|var|fun|class)$/.test(y)) break;
            else if (T[k].id || T[k].str) { const b = keyTo(keyAt(T, k, T.length)); if (b) b.start = true; }
          }
          continue;
        }
        if (helpers.has(x) && (/^[({]$/.test(T[i + 1]?.x || '') || T[i - 1]?.x === '::')) targets = helpers.get(x);
        else if (NAV.test(x)) { const c = callAt(T, i); if (c?.args) { const b = keyTo(keyAt(T, ...c.args)); if (b) targets = [b]; else { const r = []; for (let k = c.args[0]; k < c.args[1]; k++) { const v = T[k].d?.view && ofView.get(T[k].d); if (v) r.push(v); } targets = r; } } }
        else if (f.ext === 'swift' && T[i].d?.view && T[i + 1]?.x === '(' && ofView.has(T[i].d)) targets = [ofView.get(T[i].d)];
        else if (T[i].d?.view && ofView.has(T[i].d) && !scopes.some(s => i > s.a && i < s.b) && T[i + 1]?.x === '(') targets = [ofView.get(T[i].d)];
        if (!targets.length) continue;
        const inner = scopes.filter(s => i > s.a && i < s.b).sort((a, b) => (a.b - a.a) - (b.b - b.a))[0];
        const src = inner ? [inner.b0] : ownerAt(f, i);
        if (src.length) for (const s of src) for (const t of targets) link(s, t, { file: f, s: T[i].s });
        else { const fn = f.decls.filter(d => d.kind === 'function_declaration' && i >= d.t0 && i < d.t1 && !isComposable(d)).pop(); if (fn && !NAV.test('^' + fn.name) && fn.name.length > 3) { const h = helpers.get(fn.name) || []; for (const t of targets) if (!h.includes(t)) h.push(t); if (h.length <= 2) helpers.set(fn.name, h); } }
      }
    }
  }

  /* which card uses which: cards are {id, file, d}. Code outside any card's own declaration counts for the file's first card */
  function cardLinks(cards) {
    const by = new Map(), out = new Map(), top = d => { while (d.parent) d = d.parent; return d; };
    for (const c of cards) { let e = by.get(c.file); if (!e) by.set(c.file, e = { first: c, own: new Map() }); if (c.d) { e.own.set(top(c.d), c); for (const d of c.file.decls) if (!d.parent && d.name === c.d.name && !e.own.has(d)) e.own.set(d, c); } }
    const owner = d => { const e = by.get(d.file); return e && (e.own.get(top(d)) || e.first); };
    for (const [f, e] of by) for (const d of f.decls) {
      if (d.parent || isPreview(d)) continue; const a = e.own.get(d) || e.first;
      for (let k = d.t0; k < d.t1; k++) { const t = f.toks[k].d; if (!t) continue; const b = owner(t); if (b && b !== a) { const key = a.id + '\n' + b.id; out.set(key, (out.get(key) || 0) + 1); } }
    }
    return [...out].map(([k, n]) => [...k.split('\n'), n]);
  }

  /* main files and helpers of one folder. A helper is a file the feature's main files need, not one that stands for the feature */
  function splitFolder(files, mainFiles) {
    let main = files.filter(f => mainFiles.has(f));
    if (!main.length) { // no screens here: files used only by their neighbours are the helpers
      const dir = f => f.path.slice(0, -f.name.length), code = files.filter(f => f.toks.length); if (code.length < 3) return null;
      const helper = f => { const u = [...f.in.keys()].filter(x => x.layer !== 'test'); return u.length && u.every(x => dir(x) === dir(f)); };
      main = files.filter(f => !helper(f));
    }
    return main.length && main.length < files.length ? { main, rest: files.filter(f => !main.includes(f)) } : null;
  }

  /* preview images: files named by a manifest (compose-preview) or by function name */
  function attachImages(model, images) { // images: [{fn, file, url, label}]
    for (const b of model.bundles) b.images = [];
    model.viewImages = new Map();
    for (const im of images) {
      const p = model.previews.find(p => p.d.name === im.fn && (!im.file || p.d.file.name === im.file)) || model.previews.find(p => p.d.name === im.fn);
      const add = d => { let a = model.viewImages.get(d.file); if (!a) model.viewImages.set(d.file, a = []); a.push(im); };
      if (!p) continue; const hit = new Set();
      for (const d of p.shows) { const b = model.viewBundle.get(d); if (b) hit.add(b); else add(d); }
      if (!hit.size) for (const b of model.bundles) if (b.screens.some(s => s.file === p.d.file)) hit.add(b);
      for (const b of hit) b.images.push(im); add(p.d);
    }
  }
  return { prep, parseFile, buildModel, attachImages, cardLinks, splitFolder, lineOf, LAYERS, isPreview, isComposable };
})();
if (typeof module !== 'undefined') module.exports = Analyze;
