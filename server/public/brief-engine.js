/* server/public/brief-engine.js
   Moteur local pour rendre un “template JSON à trous” (tableau []) avec des données.
   Types de nœuds supportés :
   - "string" : rendu tel quel
   - { var, fmt?, sign?, default? } : insertion de variable formatée
   - { if, then:[], else?:[] } : condition simple avec sous-blocs
*/

(function () {
  const locale = (navigator.language || 'fr-FR');

  /* ---------- Utils ---------- */
  function getPath(obj, path) {
    if (!path) return undefined;
    return path.split('.').reduce((acc, k) => (acc == null ? acc : acc[k]), obj);
  }

  function isNumberLike(v) {
    return typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)));
  }

  function fmtNumber(n, opts = {}) {
    const { min = 0, max = 2 } = opts;
    try {
      return new Intl.NumberFormat(locale, {
        minimumFractionDigits: min,
        maximumFractionDigits: max
      }).format(Number(n));
    } catch { return String(n); }
  }

  function fmtCurrencyEUR(n, opts = {}) {
    try {
      return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'EUR',
        maximumFractionDigits: (Math.abs(n) % 1 === 0) ? 0 : 2
      }).format(Number(n));
    } catch { return String(n) + ' €'; }
  }

  function fmtPercent(n, { sign = false } = {}) {
    let num = Number(n);
    if (!isFinite(num)) return String(n);
    let s = Math.abs(num) >= 1 ? fmtNumber(num, { min: 0, max: 2 }) + '%' : (num * 100).toFixed(2) + '%';
    if (sign && num > 0) s = '+' + s;
    return s;
  }

  function fmtDateISO(d) {
    try {
      const date = (typeof d === 'string' || typeof d === 'number') ? new Date(d) : d;
      return date.toLocaleDateString(locale, { year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch { return String(d); }
  }

  function formatValue(v, fmt, node) {
    if (v == null || v === '') return node?.default ?? '';
    switch (fmt) {
      case 'int':       return fmtNumber(Math.round(Number(v)), { min: 0, max: 0 });
      case 'number':    return fmtNumber(v, { min: 0, max: 2 });
      case 'eur':       return fmtCurrencyEUR(v);
      case 'pct':       return fmtPercent(v, { sign: !!node?.sign });
      case 'date':      return fmtDateISO(v);
      case undefined:   return String(v);
      default:          return String(v);
    }
  }

  /* ---------- Expression booléenne limitée (use_if / if) ---------- */
  function evalExpr(expr, data) {
    // Whitelist très stricte pour éviter l'injection (alpha-num, ., () && || ! < > = space, _)
    if (!/^[\w\s\.\!\=\<\>\&\|\(\)\+\-\*\/%]+$/.test(expr)) return false;

    // Remplace les chemins x.y.z par leur valeur JSON.stringify
    const replaced = expr.replace(
      /\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\b/g,
      (m) => {
        if (['true', 'false', 'null', 'undefined'].includes(m)) return m;
        const val = getPath(data, m);
        return JSON.stringify(val);
      }
    );
    try {
      // eslint-disable-next-line no-new-func
      return Function('"use strict"; return (' + replaced + ');')();
    } catch {
      return false;
    }
  }

  /* ---------- Rendu récursif ---------- */
  function renderNode(node, data) {
    if (node == null) return '';
    if (typeof node === 'string') return node;

    // Variable
    if (node && typeof node === 'object' && 'var' in node) {
      const raw = getPath(data, node.var);
      return formatValue(raw, node.fmt, node);
    }

    // Condition
    if (node && typeof node === 'object' && 'if' in node) {
      const ok = evalExpr(String(node.if), data);
      const branch = ok ? node.then : node.else;
      return Array.isArray(branch) ? renderArray(branch, data) : '';
    }

    // Sécurité : objets non reconnus => ignorés
    return '';
  }

  function renderArray(arr, data) {
    let out = '';
    for (const item of arr) out += renderNode(item, data);
    return out;
  }

  /* ---------- API publique ---------- */
  function render(templateArray, data) {
    if (!Array.isArray(templateArray)) throw new Error('Template doit être un tableau []');
    return renderArray(templateArray, data);
  }

  // Expose dans window
  window.BriefEngine = { render, _util: { getPath, evalExpr, formatValue } };
})();
