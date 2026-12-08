// Backend-only, editable list. Exact names, not a fuzzy or semantic classifier.
export const BLOCKED_WORDS = [
 '习近平','李强','赵乐际','王沪宁','蔡奇','丁薛祥','李希','韩正',
 '王毅','尹力','石泰峰','刘国中','李干杰','李书磊','李鸿忠','何立峰',
 '张国清','陈文清','陈吉宁','陈敏尔','袁家军','黄坤明','刘金国','王小洪','张又侠',
 '胡锦涛','温家宝','江泽民','朱镕基','李克强','王岐山','李鹏','邓小平','毛泽东','周恩来','刘少奇','华国锋'
];
const variants={習:'习',強:'强',趙:'赵',樂:'乐',際:'际',滬:'沪',寧:'宁',韓:'韩',劉:'刘',國:'国',幹:'干',傑:'杰',書:'书',鴻:'鸿',張:'张',陳:'陈',敏:'敏',爾:'尔',軍:'军',錦:'锦',濤:'涛',溫:'温',寶:'宝',澤:'泽',鎔:'镕',鵬:'鹏',鄧:'邓',東:'东',來:'来',華:'华',鋒:'锋',曉:'晓',紅:'红'};
export function normalizeText(text){return Array.from(text.normalize('NFKC'),c=>variants[c]||c).join('').replace(/[^\p{Script=Han}]/gu,'')}
export function containsBlocked(text){const normalized=normalizeText(text);return BLOCKED_WORDS.some(word=>normalized.includes(word))}
