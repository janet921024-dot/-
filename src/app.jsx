const { useState, useEffect, useRef } = React;

// 客人網頁（index.html）與後台（admin.html）共用同一份程式，依網址決定顯示哪一邊
const IS_ADMIN_PAGE = /admin\.html$/.test(window.location.pathname);

// 從重設密碼信的連結回來時，網址會帶 type=recovery；連結失效則帶 error_code
const OPENED_FROM_RESET_LINK = window.location.hash.includes('type=recovery');
const RESET_LINK_EXPIRED = window.location.hash.includes('error_code=');

// 舊的重設密碼信會連到客人網頁：轉到後台處理
if (!IS_ADMIN_PAGE && (OPENED_FROM_RESET_LINK || RESET_LINK_EXPIRED)) {
  window.location.replace('admin.html' + window.location.hash);
}

// Supabase 連線設定（publishable key 本來就是放在網頁裡公開使用的金鑰）
const SUPABASE_URL = 'https://xqwrpedqgndhgkoxvziq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_j_inm_0LgaLkZULSkHx9Kg_odk2hljY';
// 每個網頁只建立一個連線。
// lock 不使用瀏覽器的跨分頁排隊：手機會凍結背景分頁，若凍結時正好排在隊伍裡，
// 其他分頁的登入、預約會一直等下去（Supabase 已知問題）。
const noLock = (name, acquireTimeout, fn) => fn();
// 後台：每台裝置一組隨機的裝置代碼，每次連線都帶著（副管理員只能在主管理員授權過的裝置使用，見 supabase/019）
const DEVICE_TOKEN = (() => {
  if (!IS_ADMIN_PAGE) return '';
  try {
    let t = localStorage.getItem('champion_device_token');
    if (!t || !/^[0-9a-f]{48}$/.test(t)) {
      const a = new Uint8Array(24);
      crypto.getRandomValues(a);
      t = Array.from(a, x => x.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('champion_device_token', t);
    }
    return t;
  } catch (e) { return ''; }
})();
const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  ...(DEVICE_TOKEN ? { global: { headers: { 'x-device-token': DEVICE_TOKEN } } } : {}),
  auth: IS_ADMIN_PAGE
    // 後台：保存登入狀態，並處理重設密碼信的連結
    ? { lock: noLock }
    // 客人網頁：不需要登入，不保存任何登入狀態
    : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'champion-public', lock: noLock },
});

// 資料庫回傳的錯誤代碼（見 supabase/schema.sql）對應的提示文字
// 臨打開放預約的天數：今天起到幾天後（要與 supabase/020_booking_window_open_play.sql 一致）
const BOOKING_DAYS = 14;
// 副管理員可以使用的電腦最多幾台（要與 supabase/023_device_limit.sql 一致）
const MAX_DEVICES = 3;

const ERROR_MESSAGES = {
  COACH_DEPOSIT_MAIN_ONLY: '一般教練的訂金只有主管理員可以確認。',
  NO_SHOW_MAIN_ONLY: '爽約標記只有主管理員可以取消。',
  SLOT_TAKEN: '你選的時段或場地剛剛被別人訂走了，請重新選擇。',
  OPEN_PLAY: '你選的場地在該時段保留給暢打，請改選其他場地。',
  INVALID_DATE: `只能預約今天起 ${BOOKING_DAYS} 天內的日期。`,
  INVALID_SLOT: '選擇的時段或場地無法預約，請重新選擇。',
  INVALID_NAME: '請填寫姓名（30 字以內）。',
  INVALID_PHONE: '請輸入 09 開頭的 10 碼手機號碼。',
  INVALID_CODE: '請輸入 5 位數的匯款後五碼。',
  NOT_ALLOWED: '只有主管理員可以執行這個操作。',
  RATE_LIMITED: '短時間內的操作次數太多，請過一段時間再試，或直接來電預約。',
  USER_NOT_FOUND: '找不到這個副管理員帳號。',
  INVALID_EMAIL: '請輸入正確的 Email。',
  WEAK_PASSWORD: '密碼至少要 8 碼。',
  ALREADY_ADMIN: '這個帳號已經是管理員了。',
};
const errorText = (error) => {
  const code = Object.keys(ERROR_MESSAGES).find(k => (error?.message || '').includes(k));
  return code ? ERROR_MESSAGES[code] : '連線發生問題，請稍後再試。';
};

// 球館地址（首頁與頁尾顯示，點了開 Google 地圖）
const SHOP_ADDRESS = '412臺中市大里區永隆里大明路407號';
// 暢打報名：LINE 社群「冠軍羽球館-國光店」
const LINE_COMMUNITY_URL = 'https://line.me/ti/g2/im-qrtIuDClPKxJv2jQq8Wrl4G_c782qko-E7w';
const MAP_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(SHOP_ADDRESS)}`;

// 店家資訊預設值；資料庫讀到後以資料庫為準（主管理員可在後台「設定」修改）
const DEFAULT_SHOP = { bankCode: '808', bankName: '玉山銀行', accountNumber: '0521979250523', contactPhone: '04-2407-0766' };
const shopFromRow = (r) => ({ bankCode: r.bank_code, bankName: r.bank_name, accountNumber: r.account_number, contactPhone: r.contact_phone });

// 預約系統使用條款（內容與 Claude 文件「冠軍羽球館（國光店）預約系統使用條款」一致；修改條款時兩邊一起改，並更新版本日期）
const TERMS_VERSION = '2026-12-28';
const termsSections = (phone) => [
  { title: '一、預約方式', items: [
    `1.1 預約範圍：線上僅開放臨打預約，可預約今天起 ${BOOKING_DAYS} 天內的時段。平日 9:00 至 22:00，週六、週日 7:00 至 22:00，每格 1 小時，可同時預約多個時段與多面場地（第 1 至 4 場）。`,
    '1.2 預約流程：依序選擇日期、時段、場地，先匯款訂金，再填寫姓名、手機號碼（09 開頭 10 碼）及匯款帳號後五碼送出。',
    '1.3 預約成立：送出後狀態為「等待店家確認」，店家核對匯款後改為「已確認成功」，預約才算成立。訂金未入帳或後五碼不符者，本館得取消該筆預約並釋出時段。',
    '1.4 查詢預約：可於「查詢預約」輸入姓名、手機號碼及匯款後五碼，查看預約狀態。三項資料須與預約時完全相同。',
    '1.5 暢打保留場地：暢打時段保留的場地無法線上預約，於「場地狀況」顯示為「暢打」。本館得因包場或活動調整每日保留場地。',
    '1.6 週期預約：長期固定時段（月繳、季繳、半年繳、年繳）不開放線上預約，請直接洽詢本館，由店家建立。',
  ] },
  { title: '二、付款與使用時間', items: [
    `2.1 訂金：每面場地每小時訂金新台幣 ${DEPOSIT_PER_COURT_HOUR} 元，系統會依場地數與時數自動計算，請匯入預約頁面顯示的本館帳戶。`,
    '2.2 尾款：場租扣除訂金後的餘額，於到場時付清。',
    '2.3 使用時間：請依預約時段準時入場、準時離場，以便下一組球友使用。超時使用將依實際時間加收場租，每 30 分鐘計費。如需續租，請告知櫃檯。',
    '2.4 使用人數：每面場地使用人數不限，預約時段內場地由預約人使用。',
  ] },
  { title: '三、改期與未到場', items: [
    `3.1 改期方式：改期一律以電話 ${phone} 告知，以本館接到電話的時間為準。`,
    '3.2 不退款：預約成立後，除第 3.5、3.6 條情形外，已付訂金一律不退還，無法到場請改期。',
    '3.3 改期規定：開場前 24 小時以前可改期，改至有空位的時段，訂金直接轉到新時段；開場前 24 小時內不受理改期。',
    '3.4 未到場：未改期且未到場者，訂金不予退還，亦不予補時。',
    '3.5 天災與停課停班：台中市政府宣布停止上班上課（如颱風）時，當日預約可免費改期，或申請訂金全額退款，由預約人選擇。',
    `3.6 本館因素：因停電、設備故障、預約系統故障或其他本館因素導致場地無法使用，本館將安排補時、免費改期或訂金全額退款，由預約人選擇。第 3.5 條及本條的退款，請預約人來電 ${phone}，告知姓名、手機號碼、匯款後五碼及退款帳戶（銀行代碼與帳號），經本館核對後匯回該帳戶。`,
  ] },
  { title: '四、暢打規範', items: [
    '4.1 暢打時段與規則：平日 13:00 至 17:00、假日 18:00 至 22:00，每段 4 小時；平日原則保留第 2、3 場，假日保留第 2、3、4 場。以程度 3 級以上球友為主，採 4 上 4 下、21 分制，打法比照球隊練球。滿 4 人開打，滿 9 人加開場地。球拍與羽球請自備。',
    '4.2 預約優惠：暢打不使用本預約系統，請加入本館 LINE 社群預約，經球館確認後享預約價。未預約者可現場報名，依當日剩餘名額而定，並須至櫃檯登記；現場報名每人比預約價多新台幣 5 元。實際價格以官方公告為準。',
    '4.3 程度安排：為維持比賽品質，現場得依球友程度調整分組，請球友互相尊重、配合安排。',
    '4.4 暢打取消：暢打不適用第三章。如需取消，請最晚於暢打開始前 1 小時通知球館；需更改人數請提前告知。',
    '4.5 學生價：須出示有註冊章的學生證或在學證明。',
  ] },
  { title: '五、場館使用規範', items: [
    '5.1 用途限制：本館僅供羽球運動使用，外部教練可帶課；未經同意不得從事商業拍攝或其他用途。',
    '5.2 禁止行為：館內禁止吸菸（含電子菸）、飲酒、賭博、吸食毒品及其他違法行為。違者本館得請其立即離場，所付費用不予退還，並依法處理。',
    '5.3 穿著規定：請穿著羽球鞋或室內運動鞋入場，禁止穿著黑底鞋、外出鞋上場，以保護球場地墊。',
    '5.4 飲食：館內可飲食，請保持場地整潔。',
    '5.5 監視系統：為維護安全，館內公共區域設有監視錄影系統，影像僅用於安全維護、釐清事故及配合司法調查。衛浴與更衣區域不設置監視器，且禁止任何人於該區域攝影錄影。',
    '5.6 衛浴使用：請保持衛浴整潔，勿於洗手台或淋浴區清洗衣物鞋襪。地面可能濕滑，請小心行走。',
  ] },
  { title: '六、器材與個人物品', items: [
    '6.1 設備使用：球網、球柱、空調、燈光及公用設備請依說明使用，未經同意請勿搬動、調整或拆解。',
    '6.2 毀損賠償：因故意或使用不當導致設備毀損，使用者應負擔實際修繕或重置費用。',
    '6.3 個人物品：請妥善保管個人物品，貴重物品請隨身攜帶。除本館有故意或重大過失外，本館不負保管責任。',
    '6.4 失物招領：遺失物品本館代為保管 30 天，逾期未領取將自行處理。',
  ] },
  { title: '七、運動安全', items: [
    '7.1 自身健康：請依自身身體狀況運動。有心臟病、高血壓或其他不適合激烈運動之情形，請先諮詢醫師，身體不適時請立即停止運動。',
    '7.2 運動傷害：羽球運動有一定受傷風險。使用者因自身動作、與其他球友碰撞或不當使用器材所致之傷害，應自行負責；但因本館設施維護不當，或本館有故意、過失所致者，本館依法負責。',
    { text: '7.3 未成年人：', list: ['未滿 6 歲：須由家長全程陪同', '6 至 12 歲：建議由家長陪同；未陪同者，家長應自行負擔孩童安全監護責任', '12 歲以下孩童使用衛浴，須由家長陪同'] },
  ] },
  { title: '八、個人資料保護', items: [
    '8.1 蒐集項目：本館蒐集預約人姓名、手機號碼、匯款帳號後五碼，以及預約與到場紀錄。',
    '8.2 使用目的：僅用於預約管理、聯繫通知、退款處理、場館安全及活動訊息推播，不會提供給第三方，但依法令要求者除外。',
    `8.3 當事人權利：預約人可來電 ${phone} 查詢、更正或要求刪除個人資料。`,
    '8.4 行銷訊息：預約人可隨時來電取消接收活動訊息。',
    '8.5 裝置記憶：預約系統會在您使用的裝置上記住上次填寫的姓名、手機號碼與匯款後五碼，方便下次帶入。使用公用或他人裝置預約者，請自行清除瀏覽器資料。',
  ] },
  { title: '九、條款修改與聯絡方式', items: [
    '9.1 條款修改：本館得視營運需要修改本條款，修改內容將於生效前 7 天公告於預約系統與館內。涉及費用或改期規定之變更，不影響變更前已完成之預約。',
    '9.2 活動規則：本館舉辦之優惠活動，以各活動公告內容為準。',
    `9.3 聯絡我們：如有任何問題，歡迎來電 ${phone} 聯繫。地址：${SHOP_ADDRESS}。`,
  ] },
];

// 條款開頭的說明
const TERMS_INTRO = '歡迎使用冠軍羽球館（國光店）預約系統（以下簡稱「本館」）。預約或進入場館前，請先閱讀以下條款。勾選「我已閱讀並同意」或完成預約，即表示您同意遵守本條款。';
// 預設條款轉成後台可以修改的文字：「一、」開頭是標題，「・」開頭是小項目，其他每一行是一段
const defaultTermsText = (phone) => [
  TERMS_INTRO,
  ...termsSections(phone).flatMap(sec => ['', sec.title, ...sec.items.flatMap(item => typeof item === 'string' ? [item] : [item.text, ...item.list.map(li => `・${li}`)])]),
].join('\n');
// 後台修改過的文字轉回畫面：{ kind: 'h' 標題 | 'li' 小項目 | 'p' 段落, text }
const parseTermsText = (text) => text.split('\n').map(l => l.trim()).filter(Boolean).map(l =>
  /^[一二三四五六七八九十]+、/.test(l) ? { kind: 'h', text: l }
  : /^[・•\-]\s*/.test(l) ? { kind: 'li', text: l.replace(/^[・•\-]\s*/, '') }
  : { kind: 'p', text: l });

// 資料庫欄位（底線命名）轉成畫面用的欄位
const fromRow = (r) => ({
  id: r.id, date: r.date, times: r.times, court: r.court, name: r.name,
  userPhone: r.user_phone, transferCode: r.transfer_code,
  isConfirmed: r.is_confirmed, isBulk: r.is_bulk, noShow: r.no_show, createdAt: r.created_at,
});

// Supabase 每次最多回傳 1000 筆，分頁讀完
const fetchAll = async (makeQuery) => {
  let rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await makeQuery().range(from, from + 999);
    if (error) return { error };
    rows = rows.concat(data);
    if (data.length < 1000) return { data: rows };
  }
};

// 白天／黑夜模式（data-theme 由 index.html 開頭的小程式先設定好）
const isLightTheme = () => document.documentElement.getAttribute('data-theme') === 'light';

// 自訂羽毛球圖示元件
const BadmintonIcon = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'inline-block', width: '1em', height: '1em' }}>
    <path d="M7 17l-3 3 3 3 3-3" />
    <path d="M11 13l-4 4" />
    <path d="M12.5 11.5l-3 3" />
    <path d="M14.5 9.5l-2.5 2.5" />
    <path d="M17 7c2 2 3.5 1.5 5-1-2.5-1.5-3-3-1-5-2.5 1.5-3 3-1 5" />
    <path d="M21 2c-3.5 0-6.5 2-8 5.5l-5 5c-1 1-1.5 2.5-1 4s2 2.5 3 2.5 2.5-1 4-1l5-5c3.5-1.5 5.5-4.5 5.5-8z" />
    <path d="M10 18a2 2 0 100-4 2 2 0 000 4z" />
  </svg>
);

// ===================== 財務報表（只讀取預約資料，不會修改） =====================
// 線上訂金來自預約資料（每場地每小時 NT$100，只算客人自己預約、有填匯款後五碼的）；
// 暢打收費（學生、成人）與羽球用品銷售（逐項：分類、商品名稱、數量、單價）由主管理員每天手動登記
// （daily_income、goods_items，見 supabase/009～011）。
// 週期預約的費用與尾款沒有記錄在系統裡，不在報表中。
const DEPOSIT_PER_COURT_HOUR = 100;
const FINANCE_CATEGORIES = [
  // 顏色依序通過色盲與深藍背景對比檢查（dataviz validate_palette.js，dark、surface #172554）
  { key: 'walkin', label: '臨打', color: '#338ced' },
  { key: 'bulk', label: '週期', color: '#e76624' },
  { key: 'internal', label: '後台單次', color: '#00a888' },
  { key: 'coach', label: '教練', color: '#d28e05' },
];
// 收入圖用另一組顏色，避免同一頁上同色代表兩種東西（同樣通過檢查）
const INCOME_CATEGORIES = [
  { key: 'deposit', label: '線上訂金', color: '#e24d8b' },
  { key: 'openplay', label: '暢打', color: '#0aac23' },
  { key: 'goods', label: '用品', color: '#9887ef' },
  { key: 'drinks', label: '飲料', color: '#13a3b4' }, // 深藍與白色背景都通過檢查
];
// 暢打分學生、成人（預設單價，可在登記時修改；每天的紀錄保留當天單價）
const OPEN_PLAY_TYPES = [
  { key: 'student', label: '學生', defaultPrice: 130, count: 'people', unit: '人' },
  { key: 'adult', label: '成人', defaultPrice: 160, count: 'people', unit: '人' },
];
// 飲料（預設單價，可在登記時修改；對應 daily_income 的 *_qty、*_price，見 supabase/012_drinks.sql）
const DRINK_TYPES = [
  { key: 'big_water', label: '大水', defaultPrice: 25, count: 'qty', unit: '瓶' },
  { key: 'small_water', label: '小水', defaultPrice: 15, count: 'qty', unit: '瓶' },
  { key: 'other_drink', label: '其他', defaultPrice: 25, count: 'qty', unit: '份' },
];
// 用 ＋／－ 計數的項目（暢打人數、飲料數量）
const COUNTED_TYPES = [...OPEN_PLAY_TYPES, ...DRINK_TYPES];
const rowCount = (r, t) => r[`${t.key}_${t.count}`] || 0;
// 羽球用品分類（對應 goods_items.category，見 supabase/011_goods_items.sql）
const GOODS_TYPES = [
  { key: 'shoes', label: '球鞋' },
  { key: 'stringing', label: '穿線' },
  { key: 'racket', label: '球拍' },
  { key: 'shuttle', label: '羽毛球' },
  { key: 'other', label: '其他' },
];
const rowSum = (types, r) => types.reduce((s, t) => s + rowCount(r, t) * (r[`${t.key}_price`] || 0), 0);
const rowOpenPlay = (r) => rowSum(OPEN_PLAY_TYPES, r);
const rowDrinks = (r) => rowSum(DRINK_TYPES, r);
const INCOME_DRAFT_KEY = 'champion-income-draft'; // 還沒儲存的登記暫存在這台裝置
const itemsTotal = (items) => (items || []).reduce((s, it) => s + it.quantity * it.unit_price, 0);
const goodsLabel = (key) => (GOODS_TYPES.find(g => g.key === key) || GOODS_TYPES[GOODS_TYPES.length - 1]).label;
// 資料庫還沒執行 011_goods_items.sql 時的錯誤（找不到函式或資料表）
const isIncomeSchemaError = (error) => /save_daily_income|delete_daily_income|goods_items|daily_income|schema cache|function/.test(error?.message || '');
// 只留數字（輸入框不用上下鍵，手機跳出數字鍵盤）
const digitsOnly = (v, max = 7) => String(v).replace(/\D/g, '').slice(0, max);
// 收入趨勢圖的「總收入」線：中性淺色，和三個收入分類區隔
const TREND_TOTAL = { key: 'total', label: '總收入', color: 'var(--chart-total)' };

// 熱度圖：深色＝少、淺色＝多（同一個藍色，深→淺）
const HEAT_STEPS = ['#0e3d7e', '#1757ac', '#2370cd', '#338ced', '#6aabf1', '#9dc8f7'];
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

const pad2 = (n) => String(n).padStart(2, '0');
const courtHours = (b) => b.times.length * b.court.length;
const money = (n) => `NT$ ${n.toLocaleString('zh-TW')}`;

// 刻度：讓最上面的格線是好讀的整數
const niceMax = (v) => {
  if (v <= 4) return 4;
  const step = Math.pow(10, Math.floor(Math.log10(v)));
  const m = [1, 2, 2.5, 5, 10].find(f => f * step >= v / 4) * step;
  return Math.ceil(v / m) * m;
};

// 堆疊長條圖：每張圖只有一個數值軸
function StackedBarChart({ title, cats, buckets, series, format, tooltipTitle, ariaLabel, emptyText }) {
  const [hover, setHover] = useState(null);
  const W = 720, H = 240, L = 56, R = 8, T = 12, B = 28;
  const totals = buckets.map(x => cats.reduce((s, c) => s + series[x.id][c.key], 0));
  const catTotals = Object.fromEntries(cats.map(c => [c.key, buckets.reduce((s, x) => s + series[x.id][c.key], 0)]));
  const yMax = niceMax(Math.max(1, ...totals));
  const slot = (W - L - R) / buckets.length;
  const barW = Math.max(4, Math.min(28, slot * 0.6));
  const y = (v) => T + (H - T - B) * (1 - v / yMax);
  const ticks = [0, yMax / 4, yMax / 2, (3 * yMax) / 4, yMax];
  const labelEvery = buckets.length > 20 ? 5 : 1;
  const roundedTop = (x, yTop, w, h, r) => {
    const rr = Math.min(r, w / 2, h);
    return `M${x},${yTop + h}V${yTop + rr}Q${x},${yTop} ${x + rr},${yTop}H${x + w - rr}Q${x + w},${yTop} ${x + w},${yTop + rr}V${yTop + h}Z`;
  };
  const tickLabel = (v) => format(Number.isInteger(v) ? v : Math.round(v * 10) / 10, true);
  return (
    <div className="bg-blue-950 rounded-2xl border border-blue-800 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h4 className="text-white font-bold">{title}</h4>
        <div className="flex flex-wrap gap-x-4 gap-y-1" aria-label="圖例">
          {cats.map(c => (
            <span key={c.key} className="flex items-center gap-1.5 text-xs text-blue-100">
              <span className="w-3 h-3 rounded-sm" style={{ background: c.color }}></span>{c.label} <span className="text-blue-400 tabular-nums">{format(catTotals[c.key])}</span>
            </span>
          ))}
        </div>
      </div>
      {/* 手機上維持可讀的大小，圖表在自己的框裡左右滑動 */}
      <div className="overflow-x-auto custom-scrollbar">
        <div className="relative min-w-[600px]" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={ariaLabel}>
            {ticks.map(v => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} style={{ stroke: 'var(--chart-grid)' }} strokeWidth="1" />
                <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" style={{ fill: 'var(--chart-text)' }} className="tabular-nums">{tickLabel(v)}</text>
              </g>
            ))}
            {buckets.map((bk, i) => {
              const x = L + slot * i + (slot - barW) / 2;
              let acc = 0;
              const segs = cats.filter(c => series[bk.id][c.key] > 0);
              return (
                <g key={bk.id}>
                  {segs.map((c, si) => {
                    const v = series[bk.id][c.key];
                    const yTop = y(acc + v);
                    const h = y(acc) - y(acc + v);
                    acc += v;
                    const gap = si < segs.length - 1 ? 2 : 0; // 堆疊段之間留 2px 縫
                    return si === segs.length - 1
                      ? <path key={c.key} d={roundedTop(x, yTop, barW, Math.max(0, h), 4)} fill={c.color} />
                      : <rect key={c.key} x={x} y={yTop + gap} width={barW} height={Math.max(0, h - gap)} fill={c.color} />;
                  })}
                  {(i % labelEvery === 0 || buckets.length <= 12) && (
                    <text x={L + slot * i + slot / 2} y={H - 10} textAnchor="middle" fontSize="11" style={{ fill: 'var(--chart-text)' }}>{bk.label}</text>
                  )}
                  <rect x={L + slot * i} y={T} width={slot} height={H - T - B} fill="transparent"
                    onMouseEnter={() => setHover({ i, bk })} onFocus={() => setHover({ i, bk })} onClick={() => setHover({ i, bk })} tabIndex={0}
                    aria-label={`${bk.id}：${format(totals[i])}`} />
                </g>
              );
            })}
            {hover && <line x1={L + slot * hover.i + slot / 2} x2={L + slot * hover.i + slot / 2} y1={T} y2={H - B} style={{ stroke: 'var(--chart-cursor)' }} strokeWidth="1" strokeDasharray="3 3" pointerEvents="none" />}
          </svg>
          {hover && (
            <div className="absolute top-0 pointer-events-none bg-blue-900 border border-blue-600 rounded-lg px-3 py-2 text-xs text-blue-100 shadow-xl"
              style={{ left: `${Math.min(70, Math.max(0, ((L + slot * hover.i) / W) * 100))}%` }}>
              <p className="font-bold text-white mb-1">{tooltipTitle(hover.bk)}：{format(totals[hover.i])}</p>
              {cats.map(c => (
                <p key={c.key} className="flex items-center gap-1.5 tabular-nums">
                  <span className="w-2 h-2 rounded-sm" style={{ background: c.color }}></span>{c.label} {format(series[hover.bk.id][c.key])}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
      {totals.every(t => t === 0) && <p className="text-center text-blue-400 text-sm mt-2">{emptyText}</p>}
      <details className="mt-3">
        <summary className="text-xs text-blue-300 cursor-pointer select-none">以表格查看</summary>
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-xs text-blue-100 tabular-nums min-w-[420px]">
            <thead><tr className="text-blue-300 text-left"><th className="py-1 pr-3">期間</th>{cats.map(c => <th key={c.key} className="py-1 pr-3 text-right">{c.label}</th>)}<th className="py-1 text-right">合計</th></tr></thead>
            <tbody>
              {buckets.map((bk, i) => totals[i] > 0 && (
                <tr key={bk.id} className="border-t border-blue-800/60"><td className="py-1 pr-3">{tooltipTitle(bk)}</td>{cats.map(c => <td key={c.key} className="py-1 pr-3 text-right">{format(series[bk.id][c.key])}</td>)}<td className="py-1 text-right font-bold">{format(totals[i])}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

// 折線圖：收入趨勢（每條線一個收入分類，加上總收入），只有一個數值軸
function LineChart({ title, controls, points, lines, format, ariaLabel, emptyText }) {
  const [hover, setHover] = useState(null);
  const W = 720, H = 240, L = 56, R = 8, T = 14, B = 28;
  const yMax = niceMax(Math.max(1, ...points.flatMap(p => lines.map(l => p[l.key]))));
  const slot = (W - L - R) / points.length;
  const x = (i) => L + slot * i + slot / 2;
  const y = (v) => T + (H - T - B) * (1 - v / yMax);
  const ticks = [0, yMax / 4, yMax / 2, (3 * yMax) / 4, yMax];
  const sums = Object.fromEntries(lines.map(l => [l.key, points.reduce((s, p) => s + p[l.key], 0)]));
  const empty = points.every(p => lines.every(l => p[l.key] === 0));
  return (
    <div className="bg-blue-950 rounded-2xl border border-blue-800 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h4 className="text-white font-bold">{title}</h4>
        {controls}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mb-3" aria-label="圖例">
        {lines.map(l => (
          <span key={l.key} className="flex items-center gap-1.5 text-xs text-blue-100">
            <span className="w-4 rounded-full" style={{ background: l.color, height: l.key === 'total' ? 3 : 2 }}></span>{l.label} <span className="text-blue-400 tabular-nums">{format(sums[l.key])}</span>
          </span>
        ))}
      </div>
      <div className="overflow-x-auto custom-scrollbar">
        <div className="relative min-w-[600px]" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={ariaLabel}>
            {ticks.map(v => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} style={{ stroke: 'var(--chart-grid)' }} strokeWidth="1" />
                <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" style={{ fill: 'var(--chart-text)' }} className="tabular-nums">{format(Math.round(v), true)}</text>
              </g>
            ))}
            {points.map((p, i) => <text key={p.id} x={x(i)} y={H - 10} textAnchor="middle" fontSize="11" style={{ fill: 'var(--chart-text)' }}>{p.label}</text>)}
            {hover && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} style={{ stroke: 'var(--chart-cursor)' }} strokeWidth="1" strokeDasharray="3 3" pointerEvents="none" />}
            {/* 總收入畫在最上層，比較粗 */}
            {[...lines].reverse().map(l => (
              <g key={l.key} pointerEvents="none">
                <path d={points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p[l.key])}`).join('')} fill="none" stroke={l.color} strokeWidth={l.key === 'total' ? 3 : 2} strokeLinejoin="round" strokeLinecap="round" />
                {points.map((p, i) => <circle key={p.id} cx={x(i)} cy={y(p[l.key])} r={hover === i ? 4.5 : 3} fill={l.color} style={{ stroke: 'var(--chart-surface)' }} strokeWidth="1.5" />)}
              </g>
            ))}
            {points.map((p, i) => (
              <rect key={p.id} x={L + slot * i} y={T} width={slot} height={H - T - B} fill="transparent" tabIndex={0}
                onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}
                aria-label={`${p.title}：${lines.map(l => `${l.label} ${format(p[l.key])}`).join('，')}`} />
            ))}
          </svg>
          {hover !== null && (
            <div className="absolute top-0 pointer-events-none bg-blue-900 border border-blue-600 rounded-lg px-3 py-2 text-xs text-blue-100 shadow-xl whitespace-nowrap"
              style={{ left: `${Math.min(68, Math.max(0, ((x(hover) - 40) / W) * 100))}%` }}>
              <p className="font-bold text-white mb-1">{points[hover].title}</p>
              {lines.map(l => (
                <p key={l.key} className={`flex items-center gap-1.5 tabular-nums ${l.key === 'total' ? 'font-bold text-white' : ''}`}>
                  <span className="w-2 h-2 rounded-sm" style={{ background: l.color }}></span>{l.label} {format(points[hover][l.key])}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
      {empty && <p className="text-center text-blue-400 text-sm mt-2">{emptyText}</p>}
      <details className="mt-3">
        <summary className="text-xs text-blue-300 cursor-pointer select-none">以表格查看</summary>
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-xs text-blue-100 tabular-nums min-w-[420px]">
            <thead><tr className="text-blue-300 text-left"><th className="py-1 pr-3">期間</th>{lines.map(l => <th key={l.key} className="py-1 pr-3 text-right last:pr-0">{l.label}</th>)}</tr></thead>
            <tbody>
              {points.map(p => (
                <tr key={p.id} className="border-t border-blue-800/60"><td className="py-1 pr-3 whitespace-nowrap">{p.title}</td>{lines.map(l => <td key={l.key} className={`py-1 pr-3 text-right last:pr-0 ${l.key === 'total' ? 'font-bold' : ''}`}>{format(p[l.key])}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function FinanceReport({ bookings, customerCategories, getOpenPlayCourts, getOpenPlayTimes, todayString }) {
  const [mode, setMode] = useState('month'); // 'month' 單月、'year' 全年
  const [cursor, setCursor] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() + 1 }; });

  // ---- 每日收入登記（暢打、飲料、用品）----
  const [incomeRows, setIncomeRows] = useState({}); // { 'YYYY-MM-DD': row }
  const [goodsByDate, setGoodsByDate] = useState({}); // { 'YYYY-MM-DD': [商品, ...] }
  const [incomeMissing, setIncomeMissing] = useState(''); // 需要執行的 SQL 檔名
  const defaultPrices = Object.fromEntries(COUNTED_TYPES.map(t => [`${t.key}Price`, String(t.defaultPrice)]));
  let itemKey = 0;
  const newItem = (it = {}) => ({ k: `${Date.now()}-${itemKey++}-${Math.random()}`, category: 'shuttle', name: '', qty: '1', price: '', ...it });
  const emptyEntry = (date, prices = defaultPrices) => ({
    date, note: '', ...prices,
    ...Object.fromEntries(COUNTED_TYPES.map(t => [`${t.key}Count`, 0])),
    items: [newItem()],
  });
  const pricesOf = (e) => Object.fromEntries(COUNTED_TYPES.map(t => [`${t.key}Price`, e[`${t.key}Price`]]));
  const [entry, setEntry] = useState(() => emptyEntry(todayString));
  // dirty：畫面上有還沒儲存的修改（用來暫存、提醒，也避免讀到資料時蓋掉正在輸入的數字）
  const [dirty, setDirty] = useState(false);
  const change = (fn) => { setDirty(true); setEntry(fn); };
  const clearDraft = () => { try { localStorage.removeItem(INCOME_DRAFT_KEY); } catch (e) { /* 存不了就算了 */ } };
  useEffect(() => {
    if (!dirty) return;
    try { localStorage.setItem(INCOME_DRAFT_KEY, JSON.stringify(entry)); } catch (e) { /* 無痕模式等情況存不了 */ }
  }, [entry, dirty]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const [entryBusy, setEntryBusy] = useState(false);
  const [entryNotice, setEntryNotice] = useState('');

  // 收入趨勢圖要用到近一年的資料：從 11 個月前的 1 號到今天
  const trendStart = (() => { const [ty, tm] = todayString.split('-').map(Number); const d = new Date(ty, tm - 12, 1); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`; })();
  // 讀取一段日期的登記，取代畫面上這段日期原本的資料
  const loadRange = async (from, to) => {
    const [inc, items] = await Promise.all([
      fetchAll(() => db.from('daily_income').select('*').gte('date', from).lte('date', to).order('date')),
      fetchAll(() => db.from('goods_items').select('id, date, category, item_name, quantity, unit_price').gte('date', from).lte('date', to).order('date').order('id')),
    ]);
    if (inc.error) { setIncomeMissing(/daily_income/.test(inc.error.message || '') ? '009_daily_income.sql、010_income_categories.sql、011_goods_items.sql' : ''); return; }
    const oldShape = inc.data.length > 0 && ('shoes_sales' in inc.data[0] || !('adult_people' in inc.data[0]));
    const noDrinks = inc.data.length > 0 && !('big_water_qty' in inc.data[0]);
    setIncomeMissing(items.error || oldShape ? '011_goods_items.sql 與 012_drinks.sql' : noDrinks ? '012_drinks.sql' : '');
    const outside = (obj) => Object.fromEntries(Object.entries(obj).filter(([d]) => d < from || d > to));
    setIncomeRows(prev => ({ ...outside(prev), ...Object.fromEntries(inc.data.map(r => [r.date, r])) }));
    setGoodsByDate(prev => {
      const next = outside(prev);
      (items.data || []).forEach(it => { (next[it.date] = next[it.date] || []).push(it); });
      return next;
    });
  };
  const loadYear = (year) => loadRange(`${year}-01-01`, `${year}-12-31`);
  useEffect(() => { loadYear(cursor.y); }, [cursor.y]);
  useEffect(() => { loadRange(trendStart, todayString); }, []);
  useEffect(() => {
    // 上次有沒儲存的登記（例如不小心關掉頁面）：先恢復
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(INCOME_DRAFT_KEY) || 'null'); } catch (e) { draft = null; }
    if (draft && draft.date && Array.isArray(draft.items)) {
      setEntry({ ...emptyEntry(draft.date), ...draft, items: draft.items.length ? draft.items.map(it => newItem(it)) : [newItem()] });
      setDirty(true);
      setEntryNotice(`已恢復 ${draft.date} 還沒儲存的登記，確認後請按「儲存」`);
      return;
    }
    // 單價沿用最近一次登記的金額（改價格後就會一直用新價格）
    db.from('daily_income').select('*').order('date', { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        const prices = Object.fromEntries(COUNTED_TYPES.filter(t => `${t.key}_price` in data).map(t => [`${t.key}Price`, String(data[`${t.key}_price`])]));
        setEntry(e => ({ ...e, ...prices }));
      });
  }, []);

  const editEntry = (row, quiet = false) => {
    const items = (goodsByDate[row.date] || []).map(it => newItem({ category: it.category, name: it.item_name, qty: String(it.quantity), price: String(it.unit_price) }));
    setEntry({
      date: row.date, note: row.note || '',
      ...Object.fromEntries(COUNTED_TYPES.flatMap(t => [[`${t.key}Count`, rowCount(row, t)], [`${t.key}Price`, String(row[`${t.key}_price`] ?? t.defaultPrice)]])),
      items: items.length ? items : [newItem()],
    });
    setDirty(false);
    clearDraft();
    if (!quiet) setEntryNotice(`正在修改 ${row.date} 的登記`);
  };
  // 這一天已經登記過、畫面上也沒有正在改的數字：顯示已儲存的內容，按 ＋ 就接著往上加
  useEffect(() => {
    if (!dirty && incomeRows[entry.date]) editEntry(incomeRows[entry.date], true);
  }, [incomeRows, goodsByDate]);
  const stepCount = (t, d) => change(e => ({ ...e, [`${t.key}Count`]: Math.min(1000, Math.max(0, (Number(e[`${t.key}Count`]) || 0) + d)) }));
  // 商品列
  const setItem = (k, patch) => change(e => ({ ...e, items: e.items.map(it => (it.k === k ? { ...it, ...patch } : it)) }));
  const addItem = () => change(e => ({ ...e, items: [...e.items, newItem({ category: e.items.length ? e.items[e.items.length - 1].category : 'shuttle' })] }));
  const removeItem = (k) => change(e => ({ ...e, items: e.items.length > 1 ? e.items.filter(it => it.k !== k) : [newItem()] }));
  // 以前賣過的商品：輸入名稱時可以選，並帶入上次的分類與單價
  const knownItems = {};
  Object.keys(goodsByDate).sort().forEach(d => goodsByDate[d].forEach(it => { knownItems[it.item_name] = it; }));
  const changeItemName = (it, name) => {
    const known = knownItems[name.trim()];
    setItem(it.k, known && it.price === '' ? { name, category: known.category, price: String(known.unit_price) } : { name });
  };
  const pickDate = (date) => {
    if (dirty && !window.confirm(`${entry.date} 的登記還沒儲存，要換日期嗎？（沒儲存的數字會不見）`)) return;
    const row = incomeRows[date];
    if (row) editEntry(row);
    else { setEntry(e => emptyEntry(date, pricesOf(e))); setDirty(false); clearDraft(); setEntryNotice(''); }
  };
  const toInt = (v) => (String(v).trim() === '' ? 0 : Number(v));
  // 有填名稱或單價的商品列才算（數量預設 1，不算有填）
  const filledItems = entry.items.filter(it => it.name.trim() || it.price !== '');
  const saveEntry = async (e) => {
    e.preventDefault();
    if (!entry.date) { setEntryNotice('請選擇日期'); return; }
    const record = { date: entry.date, note: entry.note.trim().slice(0, 200) };
    COUNTED_TYPES.forEach(t => { record[`${t.key}_${t.count}`] = toInt(entry[`${t.key}Count`]); record[`${t.key}_price`] = toInt(entry[`${t.key}Price`]); });
    if (COUNTED_TYPES.some(t => record[`${t.key}_${t.count}`] > 1000 || record[`${t.key}_price`] > 10000)) { setEntryNotice('暢打、飲料的數量或單價太大了，請再確認一次'); return; }
    const items = [];
    for (const [i, it] of filledItems.entries()) {
      const n = `第 ${i + 1} 項商品`;
      if (!it.name.trim()) { setEntryNotice(`${n}請填商品名稱`); return; }
      if (it.name.trim().length > 60) { setEntryNotice(`${n}的名稱太長（60 字以內）`); return; }
      if (it.price === '') { setEntryNotice(`${n}（${it.name.trim()}）請填單價`); return; }
      if (toInt(it.qty) < 1) { setEntryNotice(`${n}（${it.name.trim()}）數量至少 1`); return; }
      if (toInt(it.qty) > 1000 || toInt(it.price) > 1000000) { setEntryNotice(`${n}（${it.name.trim()}）的數量或單價太大了，請再確認一次`); return; }
      items.push({ category: it.category, item_name: it.name.trim(), quantity: toInt(it.qty), unit_price: toInt(it.price) });
    }
    if (items.length > 100) { setEntryNotice('一天最多登記 100 項商品'); return; }
    setEntryBusy(true);
    // 副管理員可能在你打開這一天之後登記了飲料或用品：先確認，避免用舊的數字蓋掉
    const { data: latest } = await db.from('daily_income').select('updated_at').eq('date', record.date).maybeSingle();
    const loaded = incomeRows[record.date];
    if (latest && latest.updated_at !== loaded?.updated_at) {
      setEntryBusy(false);
      if (!window.confirm(`${record.date} 的登記在你打開之後有人更新過（可能是副管理員登記了飲料或用品）。\n\n按「確定」：用你畫面上的數字儲存（會蓋掉對方剛登記的）。\n按「取消」：先載入最新的登記，你剛剛改的數字要重新輸入。`)) {
        setDirty(false);
        clearDraft();
        await loadRange(record.date, record.date);
        setEntryNotice(`已載入 ${record.date} 最新的登記，請確認後再修改`);
        return;
      }
      setEntryBusy(true);
    }
    const { error } = await db.rpc('save_daily_income', {
      p_date: record.date, p_student_people: record.student_people, p_student_price: record.student_price,
      p_adult_people: record.adult_people, p_adult_price: record.adult_price, p_note: record.note, p_items: items,
      ...Object.fromEntries(DRINK_TYPES.flatMap(t => [[`p_${t.key}_qty`, record[`${t.key}_qty`]], [`p_${t.key}_price`, record[`${t.key}_price`]]])),
    });
    setEntryBusy(false);
    if (error) { setEntryNotice(isIncomeSchemaError(error) ? '資料庫還沒有飲料登記功能，請先在 Supabase 執行 012_drinks.sql' : errorText(error)); return; }
    setEntryNotice(`已儲存 ${entry.date}：暢打 ${money(rowOpenPlay(record))}（學生 ${record.student_people} 人、成人 ${record.adult_people} 人），飲料 ${money(rowDrinks(record))}，用品 ${items.length} 項 ${money(itemsTotal(items))}`);
    // 儲存後畫面維持這一天的數字，之後可以繼續按 ＋ 往上加
    setDirty(false);
    clearDraft();
    loadYear(Number(entry.date.slice(0, 4)));
  };
  const deleteEntry = async (date) => {
    if (!window.confirm(`確定要刪除 ${date} 的暢打、飲料與用品登記嗎？（不會影響任何預約）`)) return;
    const { error } = await db.rpc('delete_daily_income', { p_date: date });
    if (error) { alert(isIncomeSchemaError(error) ? '資料庫還沒有商品登記功能，請先在 Supabase 執行 011_goods_items.sql' : errorText(error)); return; }
    setEntryNotice(`已刪除 ${date} 的登記`);
    if (date === entry.date) { setEntry(e => emptyEntry(date, pricesOf(e))); setDirty(false); clearDraft(); }
    loadYear(Number(date.slice(0, 4)));
  };

  const prefix = mode === 'month' ? `${cursor.y}-${pad2(cursor.m)}` : `${cursor.y}`;
  const periodLabel = mode === 'month' ? `${cursor.y} 年 ${cursor.m} 月` : `${cursor.y} 年`;
  const step = (dir) => setCursor(c => {
    if (mode === 'year') return { ...c, y: c.y + dir };
    const m = c.m + dir;
    return m < 1 ? { y: c.y - 1, m: 12 } : m > 12 ? { y: c.y + 1, m: 1 } : { ...c, m };
  });

  // 與客人名單相同的分類：被標記為教練 > 週期 > 有手機號碼的臨打 > 後台建立
  const categoryOf = (b) => {
    const phoneOk = /^09\d{8}$/.test(b.userPhone || '');
    const key = b.isBulk ? `bulk:${b.name.trim()}` : phoneOk ? b.userPhone : `name:${b.name.trim()}`;
    if (customerCategories[key] === 'coach' || customerCategories[key] === 'resident') return 'coach';
    return b.isBulk ? 'bulk' : phoneOk ? 'walkin' : 'internal';
  };

  const inPeriod = bookings.filter(b => b.date.startsWith(prefix));
  const incomeInPeriod = Object.values(incomeRows).filter(r => r.date.startsWith(prefix)).sort((a, b) => b.date.localeCompare(a.date));

  // 每一天（或每個月）的格子
  const buckets = [];
  if (mode === 'month') {
    const days = new Date(cursor.y, cursor.m, 0).getDate();
    for (let d = 1; d <= days; d++) buckets.push({ id: `${prefix}-${pad2(d)}`, label: String(d) });
  } else {
    for (let m = 1; m <= 12; m++) buckets.push({ id: `${cursor.y}-${pad2(m)}`, label: `${m}月` });
  }
  const bucketOf = (date) => (mode === 'month' ? date : date.slice(0, 7));
  const hourSeries = Object.fromEntries(buckets.map(x => [x.id, Object.fromEntries(FINANCE_CATEGORIES.map(c => [c.key, 0]))]));
  const incomeSeries = Object.fromEntries(buckets.map(x => [x.id, Object.fromEntries(INCOME_CATEGORIES.map(c => [c.key, 0]))]));
  const tooltipTitle = (bk) => (mode === 'month' ? bk.id : `${cursor.y} 年 ${bk.label}`);

  let hours = 0, depositConfirmed = 0, depositPending = 0, pastCount = 0, noShows = 0;
  const heat = WEEKDAYS.map(() => ({}));
  const people = {};
  inPeriod.forEach(b => {
    const h = courtHours(b);
    const cat = categoryOf(b);
    hours += h;
    if (hourSeries[bucketOf(b.date)]) hourSeries[bucketOf(b.date)][cat] += h;
    if (b.transferCode) {
      if (b.isConfirmed) {
        depositConfirmed += h * DEPOSIT_PER_COURT_HOUR;
        if (incomeSeries[bucketOf(b.date)]) incomeSeries[bucketOf(b.date)].deposit += h * DEPOSIT_PER_COURT_HOUR;
      } else depositPending += h * DEPOSIT_PER_COURT_HOUR;
    }
    if (b.date < todayString) { pastCount += 1; if (b.noShow) noShows += 1; }
    const wd = new Date(b.date).getDay();
    b.times.forEach(t => { heat[wd][t] = (heat[wd][t] || 0) + b.court.length; });
    const who = b.isBulk ? `週期：${b.name.trim()}` : b.name.trim();
    if (!people[who]) people[who] = { name: who, cat, hours: 0, deposit: 0, count: 0 };
    people[who].hours += h;
    people[who].count += 1;
    if (b.transferCode && b.isConfirmed) people[who].deposit += h * DEPOSIT_PER_COURT_HOUR;
  });

  let openPlayIncome = 0, goodsIncome = 0, goodsQty = 0, drinksIncome = 0;
  const drinksBy = Object.fromEntries(DRINK_TYPES.map(t => [t.key, { qty: 0, income: 0 }]));
  const openPlayBy = Object.fromEntries(OPEN_PLAY_TYPES.map(t => [t.key, { people: 0, income: 0 }]));
  incomeInPeriod.forEach(r => {
    OPEN_PLAY_TYPES.forEach(t => {
      openPlayBy[t.key].people += r[`${t.key}_people`] || 0;
      openPlayBy[t.key].income += (r[`${t.key}_people`] || 0) * (r[`${t.key}_price`] || 0);
    });
    DRINK_TYPES.forEach(t => {
      drinksBy[t.key].qty += rowCount(r, t);
      drinksBy[t.key].income += rowCount(r, t) * (r[`${t.key}_price`] || 0);
    });
    const op = rowOpenPlay(r), dr = rowDrinks(r);
    openPlayIncome += op;
    drinksIncome += dr;
    if (incomeSeries[bucketOf(r.date)]) { incomeSeries[bucketOf(r.date)].openplay += op; incomeSeries[bucketOf(r.date)].drinks += dr; }
  });
  // 用品：逐項商品
  const goodsBy = Object.fromEntries(GOODS_TYPES.map(g => [g.key, 0]));
  const products = {};
  const itemsInPeriod = Object.keys(goodsByDate).filter(d => d.startsWith(prefix)).sort().flatMap(d => goodsByDate[d]);
  itemsInPeriod.forEach(it => {
    const sub = it.quantity * it.unit_price;
    goodsIncome += sub;
    goodsQty += it.quantity;
    if (goodsBy[it.category] !== undefined) goodsBy[it.category] += sub; else goodsBy.other += sub;
    if (incomeSeries[bucketOf(it.date)]) incomeSeries[bucketOf(it.date)].goods += sub;
    const pk = `${it.category}|${it.item_name}`;
    if (!products[pk]) products[pk] = { name: it.item_name, category: it.category, qty: 0, income: 0 };
    products[pk].qty += it.quantity;
    products[pk].income += sub;
  });
  const topProducts = Object.values(products).sort((a, b) => b.income - a.income || b.qty - a.qty).slice(0, 10);
  const openPlayPeople = OPEN_PLAY_TYPES.reduce((s, t) => s + openPlayBy[t.key].people, 0);
  const drinksQty = DRINK_TYPES.reduce((s, t) => s + drinksBy[t.key].qty, 0);
  const totalIncome = depositConfirmed + openPlayIncome + goodsIncome + drinksIncome;

  // ---- 收入趨勢（近一週每天、近一年每月），不受上面選的期間影響 ----
  const [trendMode, setTrendMode] = useState('week');
  const trendPoints = (() => {
    const [ty, tm, td] = todayString.split('-').map(Number);
    const pts = [];
    if (trendMode === 'week') {
      for (let i = 6; i >= 0; i--) {
        const d = new Date(ty, tm - 1, td - i);
        const id = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
        pts.push({ id, label: `${d.getMonth() + 1}/${d.getDate()}（${WEEKDAYS[d.getDay()]}）`, title: `${id}（${WEEKDAYS[d.getDay()]}）` });
      }
    } else {
      for (let i = 11; i >= 0; i--) {
        const d = new Date(ty, tm - 1 - i, 1);
        const id = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
        pts.push({ id, label: d.getMonth() === 0 || i === 11 ? `${d.getFullYear() % 100}年${d.getMonth() + 1}月` : `${d.getMonth() + 1}月`, title: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` });
      }
    }
    const byId = Object.fromEntries(pts.map(p => [p.id, Object.assign(p, { deposit: 0, openplay: 0, goods: 0, drinks: 0 })]));
    const keyOf = (date) => (trendMode === 'week' ? date : date.slice(0, 7));
    bookings.forEach(b => { const p = byId[keyOf(b.date)]; if (p && b.transferCode && b.isConfirmed) p.deposit += courtHours(b) * DEPOSIT_PER_COURT_HOUR; });
    Object.values(incomeRows).forEach(r => { const p = byId[keyOf(r.date)]; if (p) { p.openplay += rowOpenPlay(r); p.drinks += rowDrinks(r); } });
    Object.entries(goodsByDate).forEach(([d, list]) => { const p = byId[keyOf(d)]; if (p) p.goods += itemsTotal(list); });
    pts.forEach(p => { p.total = p.deposit + p.openplay + p.goods + p.drinks; });
    return pts;
  })();

  // 可預約的場時：營業時數 × 4 個場地，扣掉保留給暢打的場時
  let capacity = 0;
  const dayCursor = new Date(cursor.y, mode === 'month' ? cursor.m - 1 : 0, 1);
  while (dayCursor.getFullYear() === cursor.y && (mode === 'year' || dayCursor.getMonth() === cursor.m - 1)) {
    const ds = `${dayCursor.getFullYear()}-${pad2(dayCursor.getMonth() + 1)}-${pad2(dayCursor.getDate())}`;
    const wd = dayCursor.getDay();
    capacity += (wd === 0 || wd === 6 ? 15 : 13) * 4 - getOpenPlayTimes(ds).length * getOpenPlayCourts(ds).length;
    dayCursor.setDate(dayCursor.getDate() + 1);
  }
  const utilization = capacity > 0 ? Math.round((hours / capacity) * 1000) / 10 : 0;

  const heatMax = Math.max(0, ...heat.flatMap(row => Object.values(row)));
  const hoursList = [];
  for (let h = 7; h <= 21; h++) hoursList.push(`${pad2(h)}:00`);
  // 黑夜：深＝少、亮＝多；白天反過來：淺＝少、深＝多
  const heatSteps = isLightTheme() ? [...HEAT_STEPS].reverse() : HEAT_STEPS;
  const heatColor = (v) => (v ? heatSteps[Math.min(heatSteps.length - 1, Math.floor((v / heatMax) * heatSteps.length))] : 'transparent');
  const topPeople = Object.values(people).sort((a, b) => b.hours - a.hours).slice(0, 10);

  const exportCsv = () => {
    const rows = [['日期', '星期', '時段', '場地', '類型', '預約人', '電話', '匯款後五碼', '場時', '訂金', '狀態', '爽約']];
    [...inPeriod].sort((a, b) => a.date.localeCompare(b.date) || a.times[0].localeCompare(b.times[0])).forEach(b => {
      const h = courtHours(b);
      rows.push([b.date, WEEKDAYS[new Date(b.date).getDay()], b.times.join(' '), b.court.join(' '),
        FINANCE_CATEGORIES.find(c => c.key === categoryOf(b)).label, b.name, b.userPhone || '', b.transferCode || '',
        h, b.transferCode ? h * DEPOSIT_PER_COURT_HOUR : 0, b.isConfirmed ? (b.isBulk ? '已付款' : '已確認') : b.isBulk ? '未付款' : '待確認', b.noShow ? '是' : '']);
    });
    rows.push([]);
    rows.push(['日期', ...OPEN_PLAY_TYPES.flatMap(t => [`${t.label}人數`, `${t.label}單價`]), '暢打收入', ...DRINK_TYPES.flatMap(t => [`${t.label}數量`, `${t.label}單價`]), '飲料收入', '用品合計', '備註']);
    [...incomeInPeriod].reverse().forEach(r => rows.push([r.date, ...OPEN_PLAY_TYPES.flatMap(t => [rowCount(r, t), r[`${t.key}_price`] || 0]), rowOpenPlay(r), ...DRINK_TYPES.flatMap(t => [rowCount(r, t), r[`${t.key}_price`] || 0]), rowDrinks(r), itemsTotal(goodsByDate[r.date]), r.note || '']));
    rows.push([]);
    rows.push(['日期', '分類', '商品名稱', '數量', '單價', '小計']);
    itemsInPeriod.forEach(it => rows.push([it.date, goodsLabel(it.category), it.item_name, it.quantity, it.unit_price, it.quantity * it.unit_price]));
    rows.push([]);
    rows.push(['合計', '線上訂金（已確認）', depositConfirmed, '暢打收入', openPlayIncome, '用品銷售', goodsIncome, '飲料銷售', drinksIncome, '總收入', totalIncome]);
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `champion-booking-report_${prefix}.csv`; // 英文檔名：部分瀏覽器不支援中文下載檔名
    document.body.appendChild(a); // 有些瀏覽器要放進頁面才會套用檔名
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const incomeTiles = [
    { label: '總收入', value: money(totalIncome), note: '線上訂金＋暢打＋飲料＋用品', hero: true },
    { label: '線上訂金（已確認）', value: money(depositConfirmed), note: `待確認 ${money(depositPending)}` },
    { label: '暢打收入', value: money(openPlayIncome), note: `${OPEN_PLAY_TYPES.map(t => `${t.label} ${openPlayBy[t.key].people}`).join(' · ')} 人次` },
    { label: '飲料銷售', value: money(drinksIncome), note: `${DRINK_TYPES.map(t => `${t.label} ${drinksBy[t.key].qty}`).join(' · ')}` },
    { label: '用品銷售', value: money(goodsIncome), note: `${goodsQty} 件 · ${new Set(itemsInPeriod.map(it => it.date)).size} 天` },
  ];
  const courtTiles = [
    { label: '預約場時', value: `${hours} 小時`, note: `${inPeriod.length} 筆預約` },
    { label: '場地使用率', value: `${utilization}%`, note: `可預約 ${capacity} 場時（已扣暢打）` },
    { label: '爽約', value: `${noShows} 筆`, note: pastCount ? `已過去 ${pastCount} 筆中 ${Math.round((noShows / pastCount) * 100)}%` : '尚無已過去的預約' },
  ];
  const tile = (t) => (
    <div key={t.label} className={`rounded-2xl border p-4 ${t.hero ? 'bg-blue-900 border-yellow-500/60 col-span-2 lg:col-span-1' : 'bg-blue-950 border-blue-800'}`}>
      <p className={`text-xs font-bold tracking-wide ${t.hero ? 'text-yellow-400' : 'text-blue-300'}`}>{t.label}</p>
      <p className={`${t.value.length > 10 ? 'text-lg' : 'text-xl'} sm:text-2xl font-extrabold text-white mt-1 tabular-nums whitespace-nowrap`}>{t.value}</p>
      <p className="text-xs text-blue-400 mt-1">{t.note}</p>
    </div>
  );
  const fieldCls = 'w-full bg-blue-900 border border-blue-700 rounded-lg p-2.5 text-white tabular-nums focus:outline-none focus:border-yellow-400';
  // 預覽：有不是 0 以上整數的欄位時顯示「—」
  const previewMoney = (n) => (Number.isInteger(n) && n >= 0 ? money(n) : '—');
  const entrySum = (types) => types.reduce((s, t) => s + toInt(entry[`${t.key}Count`]) * toInt(entry[`${t.key}Price`]), 0);
  const entryOpenPlay = entrySum(OPEN_PLAY_TYPES);
  const entryDrinks = entrySum(DRINK_TYPES);
  // ＋／－ 計數（暢打人數、飲料數量）：不用打字，每收一次錢就按一下 ＋
  const counterFieldset = (title, types, hint) => (
    <fieldset className="border border-blue-800 rounded-xl p-3">
      <legend className="px-1 text-sm font-bold text-white">{title}</legend>
      <div className="divide-y divide-blue-800/60">
        {types.map(t => {
          const n = Number(entry[`${t.key}Count`]) || 0;
          return (
            <div key={t.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <span className="w-10 text-sm font-bold text-blue-100">{t.label}</span>
              <div className="flex items-center">
                <button type="button" onClick={() => stepCount(t, -1)} disabled={n === 0} aria-label={`${t.label}減 1`} className="w-11 h-11 rounded-l-lg bg-blue-900 border border-blue-700 text-blue-200 hover:bg-blue-800 disabled:opacity-40"><i className="fas fa-minus"></i></button>
                <output id={`income-${t.key}-count`} aria-live="polite" aria-label={`${t.label}${t.unit === '人' ? '人數' : '數量'}`} className="w-14 h-11 flex items-center justify-center border-y border-blue-700 bg-blue-950 text-xl font-extrabold text-white tabular-nums">{n}</output>
                <button type="button" onClick={() => stepCount(t, 1)} disabled={n >= 1000} aria-label={`${t.label}加 1`} className="w-11 h-11 rounded-r-lg bg-yellow-500 text-ink hover:bg-yellow-400 disabled:opacity-40"><i className="fas fa-plus"></i></button>
              </div>
              <span className="ml-auto sm:order-last text-sm text-white font-bold tabular-nums whitespace-nowrap">{money(n * toInt(entry[`${t.key}Price`]))}</span>
              {/* 手機：單價放第二行；電腦：同一行 */}
              <div className="basis-full sm:basis-auto flex items-center gap-2 pl-[3.25rem] sm:pl-0">
                <span className="text-sm text-blue-300 whitespace-nowrap">{t.unit} × 單價</span>
                <div className="w-20">
                  {numField({ id: `income-${t.key}-price`, 'aria-label': `${t.label}單價（元）`, placeholder: '0', 'data-max': 5, value: entry[`${t.key}Price`], onChange: v => change(en => ({ ...en, [`${t.key}Price`]: v })) })}
                </div>
                <span className="text-sm text-blue-300">元</span>
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-blue-400 mt-2">{hint}</p>
    </fieldset>
  );
  const entryGoods = filledItems.reduce((s, it) => s + toInt(it.qty) * toInt(it.price), 0);
  const numField = (props) => <input type="text" inputMode="numeric" autoComplete="off" {...props} onChange={e => props.onChange(digitsOnly(e.target.value, props['data-max'] || 7))} className={`${fieldCls} ${props.className || ''}`} />;

  return (
    <div className="space-y-6">
      <div className="bg-blue-950 rounded-2xl border border-blue-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button onClick={() => step(-1)} aria-label="上一期" className="p-2 bg-blue-900 hover:bg-yellow-500 hover:text-ink text-blue-300 rounded-lg transition-colors"><i className="fas fa-chevron-left text-[16px]"></i></button>
          <h3 className="text-lg font-bold text-white min-w-[8.5rem] text-center tabular-nums">{periodLabel}</h3>
          <button onClick={() => step(1)} aria-label="下一期" className="p-2 bg-blue-900 hover:bg-yellow-500 hover:text-ink text-blue-300 rounded-lg transition-colors"><i className="fas fa-chevron-right text-[16px]"></i></button>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex bg-blue-900 rounded-lg p-1 border border-blue-700" role="radiogroup" aria-label="期間">
            {[['month', '單月'], ['year', '全年']].map(([k, label]) => (
              <button key={k} role="radio" aria-checked={mode === k} onClick={() => setMode(k)} className={`px-3 py-1.5 rounded-md text-sm font-bold transition-colors ${mode === k ? 'bg-yellow-500 text-ink' : 'text-blue-300 hover:text-white'}`}>{label}</button>
            ))}
          </div>
          <button onClick={exportCsv} disabled={inPeriod.length === 0 && incomeInPeriod.length === 0} className="px-3 py-2 rounded-lg text-sm font-bold bg-blue-800 text-blue-100 border border-blue-600 hover:bg-blue-700 disabled:opacity-40 whitespace-nowrap"><i className="fas fa-download mr-1 text-[14px]"></i> 匯出 CSV</button>
        </div>
      </div>

      {/* 每日收入登記 */}
      <form onSubmit={saveEntry} className="bg-blue-950 rounded-2xl border border-blue-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-white font-bold"><i className="fas fa-pen-to-square text-yellow-500 mr-2"></i>每日收入登記（暢打、飲料、羽球用品）</h4>
          <p className="text-xs text-blue-400">同一天會接著已儲存的數字往上加，按儲存後更新</p>
        </div>
        {incomeMissing && <p className="text-sm text-yellow-300 bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-3">資料庫還沒有完整的登記功能，請先在 Supabase 執行 {incomeMissing}。</p>}
        <div className="max-w-xs">
          <label htmlFor="income-date" className="block text-xs text-blue-300 mb-1">日期</label>
          <input id="income-date" type="date" max={todayString} value={entry.date} onChange={e => pickDate(e.target.value)} className={`${fieldCls}`} />
        </div>
        {dirty && <p className="text-xs font-bold text-yellow-300"><i className="fas fa-circle-exclamation mr-1"></i>有還沒儲存的修改，記得按下面的「{incomeRows[entry.date] ? '更新這一天' : '儲存'}」</p>}
        {counterFieldset('暢打', OPEN_PLAY_TYPES, '每收一位就按一下 ＋，按錯了按 －。單價會沿用上次登記的金額；改價格時直接修改，以前的紀錄不受影響。')}
        {counterFieldset('飲料', DRINK_TYPES, '賣出一瓶就按一下 ＋。飲料價格調整時直接改單價，之後就會用新價格。')}
        <fieldset className="border border-blue-800 rounded-xl p-3">
          <legend className="px-1 text-sm font-bold text-white">羽球用品銷售</legend>
          <datalist id="goods-known-names">{Object.keys(knownItems).sort().map(n => <option key={n} value={n} />)}</datalist>
          <div className="space-y-3">
            {entry.items.map((it, i) => {
              const lab = `block text-xs text-blue-300 mb-1 ${i ? 'sm:sr-only' : ''}`;
              const sub = it.price === '' ? '' : (toInt(it.qty) * toInt(it.price)).toLocaleString('zh-TW');
              return (
                <div key={it.k} className="grid grid-cols-12 gap-2 items-end pb-3 border-b border-blue-800/60 last:border-0 last:pb-0 sm:pb-0 sm:border-0">
                  <div className="col-span-4 sm:col-span-2">
                    <label htmlFor={`goods-cat-${it.k}`} className={lab}>分類</label>
                    <select id={`goods-cat-${it.k}`} value={it.category} onChange={e => setItem(it.k, { category: e.target.value })} className={`${fieldCls} px-1.5`}>
                      {GOODS_TYPES.map(g => <option key={g.key} value={g.key}>{g.label}</option>)}
                    </select>
                  </div>
                  <div className="col-span-8 sm:col-span-4">
                    <label htmlFor={`goods-name-${it.k}`} className={lab}>商品名稱</label>
                    <input id={`goods-name-${it.k}`} type="text" list="goods-known-names" maxLength={60} placeholder="例：YONEX AS-05" value={it.name} onChange={e => changeItemName(it, e.target.value)} className={fieldCls} />
                  </div>
                  <div className="col-span-3 sm:col-span-1">
                    <label htmlFor={`goods-qty-${it.k}`} className={lab}>數量</label>
                    {numField({ id: `goods-qty-${it.k}`, 'data-max': 4, value: it.qty, onChange: v => setItem(it.k, { qty: v }) })}
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <label htmlFor={`goods-price-${it.k}`} className={lab}>單價（元）</label>
                    {numField({ id: `goods-price-${it.k}`, placeholder: '0', value: it.price, onChange: v => setItem(it.k, { price: v }) })}
                  </div>
                  <div className="col-span-3 sm:col-span-2">
                    <span className={lab}>小計</span>
                    <p className="py-2.5 text-white tabular-nums text-right whitespace-nowrap">{sub || '—'}</p>
                  </div>
                  <div className="col-span-2 sm:col-span-1 text-right">
                    <button type="button" onClick={() => removeItem(it.k)} aria-label={`移除第 ${i + 1} 項商品`} className="w-10 h-[42px] rounded-lg bg-blue-900 border border-blue-700 text-blue-300 hover:bg-red-700 hover:text-white hover:border-red-600"><i className="fas fa-xmark"></i></button>
                  </div>
                </div>
              );
            })}
          </div>
          <button type="button" onClick={addItem} className="mt-3 px-3 py-2 rounded-lg text-sm font-bold bg-blue-800 text-blue-100 border border-blue-600 hover:bg-blue-700"><i className="fas fa-plus mr-1 text-[13px]"></i> 新增商品</button>
          <p className="text-xs text-blue-400 mt-2">輸入以前賣過的商品名稱時可以直接選，會帶入上次的分類與單價。沒有賣東西就留空。</p>
        </fieldset>
        <div>
          <label htmlFor="income-note" className="block text-xs text-blue-300 mb-1">備註（選填）</label>
          <input id="income-note" type="text" maxLength={200} placeholder="例：下午停電一小時" value={entry.note} onChange={e => { const note = e.target.value; change(en => ({ ...en, note })); }} className={fieldCls} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-blue-200 tabular-nums">暢打 <span className="text-white font-bold">{previewMoney(entryOpenPlay)}</span>　＋ 飲料 <span className="text-white font-bold">{previewMoney(entryDrinks)}</span>　＋ 用品 <span className="text-white font-bold">{previewMoney(entryGoods)}</span></p>
          <button type="submit" disabled={entryBusy} className="px-6 py-2.5 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400 disabled:opacity-50">{entryBusy ? '儲存中…' : incomeRows[entry.date] ? '更新這一天' : '儲存'}</button>
        </div>
        {entryNotice && <p role="status" className="text-sm text-yellow-300">{entryNotice}</p>}
        {incomeInPeriod.length > 0 && (
          <details>
            <summary className="text-xs text-blue-300 cursor-pointer select-none">{periodLabel}的登記紀錄（{incomeInPeriod.length} 天）</summary>
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-sm text-blue-100 tabular-nums min-w-[760px]">
                <thead><tr className="text-blue-300 text-xs text-left"><th className="py-1 pr-2">日期</th>{OPEN_PLAY_TYPES.map(t => <th key={t.key} className="py-1 pr-2 text-right">{t.label}</th>)}<th className="py-1 pr-2 text-right">暢打收入</th><th className="py-1 pr-2 text-right">飲料</th><th className="py-1 pr-2 text-right">用品</th><th className="py-1 pr-2">商品</th><th className="py-1 pr-2">備註</th><th className="py-1"></th></tr></thead>
                <tbody>
                  {incomeInPeriod.map(r => (
                    <tr key={r.date} className="border-t border-blue-800/60">
                      <td className="py-1.5 pr-2 whitespace-nowrap">{r.date}（{WEEKDAYS[new Date(r.date).getDay()]}）</td>
                      {OPEN_PLAY_TYPES.map(t => <td key={t.key} className="py-1.5 pr-2 text-right whitespace-nowrap">{rowCount(r, t)} 人 × {r[`${t.key}_price`] || 0}</td>)}
                      <td className="py-1.5 pr-2 text-right">{money(rowOpenPlay(r))}</td>
                      <td className="py-1.5 pr-2 text-right" title={DRINK_TYPES.map(t => `${t.label} ${rowCount(r, t)}`).join('、')}>{money(rowDrinks(r))}</td>
                      <td className="py-1.5 pr-2 text-right">{money(itemsTotal(goodsByDate[r.date]))}</td>
                      <td className="py-1.5 pr-2 text-blue-200 text-xs">{(goodsByDate[r.date] || []).map(it => `${it.item_name}${it.quantity > 1 ? ` ×${it.quantity}` : ''}`).join('、')}</td>
                      <td className="py-1.5 pr-2 text-blue-300 break-all">{r.note}</td>
                      <td className="py-1.5 text-right whitespace-nowrap">
                        <button type="button" onClick={() => editEntry(r)} className="text-xs px-2 py-1 rounded bg-blue-800 text-blue-100 border border-blue-600 hover:bg-blue-700 mr-1">修改</button>
                        <button type="button" onClick={() => deleteEntry(r.date)} className="text-xs px-2 py-1 rounded bg-red-900 text-red-300 border border-red-700 hover:bg-red-700 hover:text-white">刪除</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </form>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">{incomeTiles.map(tile)}</div>

      <LineChart
        title={trendMode === 'week' ? '收入趨勢：近一週（每天）' : '收入趨勢：近一年（每月）'}
        controls={(
          <div className="flex bg-blue-900 rounded-lg p-1 border border-blue-700" role="radiogroup" aria-label="趨勢期間">
            {[['week', '近一週'], ['year', '近一年']].map(([k, label]) => (
              <button key={k} role="radio" aria-checked={trendMode === k} onClick={() => setTrendMode(k)} className={`px-3 py-1.5 rounded-md text-sm font-bold transition-colors ${trendMode === k ? 'bg-yellow-500 text-ink' : 'text-blue-300 hover:text-white'}`}>{label}</button>
            ))}
          </div>
        )}
        points={trendPoints} lines={[TREND_TOTAL, ...INCOME_CATEGORIES]}
        format={(v, axis) => (axis ? v.toLocaleString('zh-TW') : money(v))}
        ariaLabel={`收入趨勢折線圖，${trendMode === 'week' ? '近一週每天' : '近一年每月'}`} emptyText="這段期間還沒有收入紀錄。" />

      <div className="bg-blue-950 rounded-2xl border border-blue-800 p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="min-w-0">
          <h4 className="text-white font-bold mb-2">暢打明細</h4>
          <table className="w-full text-sm text-blue-100 tabular-nums">
            <thead><tr className="text-blue-300 text-xs text-left"><th className="py-1">類別</th><th className="py-1 text-right">人次</th><th className="py-1 text-right">收入</th></tr></thead>
            <tbody>
              {OPEN_PLAY_TYPES.map(t => (
                <tr key={t.key} className="border-t border-blue-800/60"><td className="py-1.5">{t.label}</td><td className="py-1.5 text-right">{openPlayBy[t.key].people}</td><td className="py-1.5 text-right">{money(openPlayBy[t.key].income)}</td></tr>
              ))}
              <tr className="border-t border-blue-700 font-bold text-white"><td className="py-1.5">合計</td><td className="py-1.5 text-right">{openPlayPeople}</td><td className="py-1.5 text-right">{money(openPlayIncome)}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="min-w-0">
          <h4 className="text-white font-bold mb-2">飲料明細</h4>
          <table className="w-full text-sm text-blue-100 tabular-nums">
            <thead><tr className="text-blue-300 text-xs text-left"><th className="py-1">品項</th><th className="py-1 text-right">數量</th><th className="py-1 text-right">收入</th></tr></thead>
            <tbody>
              {DRINK_TYPES.map(t => (
                <tr key={t.key} className="border-t border-blue-800/60"><td className="py-1.5">{t.label}</td><td className="py-1.5 text-right">{drinksBy[t.key].qty}</td><td className="py-1.5 text-right">{money(drinksBy[t.key].income)}</td></tr>
              ))}
              <tr className="border-t border-blue-700 font-bold text-white"><td className="py-1.5">合計</td><td className="py-1.5 text-right">{drinksQty}</td><td className="py-1.5 text-right">{money(drinksIncome)}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="min-w-0">
          <h4 className="text-white font-bold mb-2">用品銷售分類</h4>
          <ul className="space-y-2">
            {GOODS_TYPES.map(g => {
              const share = goodsIncome ? goodsBy[g.key] / goodsIncome : 0;
              return (
                <li key={g.key} className="text-sm text-blue-100 tabular-nums">
                  <div className="flex justify-between gap-2"><span>{g.label}</span><span>{money(goodsBy[g.key])}<span className="text-blue-400 text-xs ml-2">{Math.round(share * 100)}%</span></span></div>
                  <div className="h-2 mt-1 rounded bg-blue-900 overflow-hidden" aria-hidden="true"><div className="h-full rounded" style={{ width: `${share * 100}%`, background: INCOME_CATEGORIES[2].color }}></div></div>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="min-w-0">
          <h4 className="text-white font-bold mb-2">熱銷商品（依銷售額）</h4>
          {topProducts.length === 0 ? <p className="text-sm text-blue-400">這段期間沒有登記商品。</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-blue-100 tabular-nums min-w-[420px]">
                <thead><tr className="text-blue-300 text-xs text-left"><th className="py-1 pr-2">商品</th><th className="py-1 pr-2">分類</th><th className="py-1 pr-2 text-right">數量</th><th className="py-1 text-right">銷售額</th></tr></thead>
                <tbody>
                  {topProducts.map(p => (
                    <tr key={`${p.category}|${p.name}`} className="border-t border-blue-800/60">
                      <td className="py-1.5 pr-2 text-white break-all">{p.name}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{goodsLabel(p.category)}</td>
                      <td className="py-1.5 pr-2 text-right">{p.qty}</td>
                      <td className="py-1.5 text-right">{money(p.income)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
      <StackedBarChart
        title={mode === 'month' ? '每日收入' : '每月收入'} cats={INCOME_CATEGORIES} buckets={buckets} series={incomeSeries}
        format={(v, axis) => (axis ? v.toLocaleString('zh-TW') : money(v))} tooltipTitle={tooltipTitle}
        ariaLabel={`${periodLabel}收入長條圖，共 ${money(totalIncome)}`} emptyText="這段期間還沒有收入紀錄。" />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">{courtTiles.map(tile)}</div>
      <StackedBarChart
        title={mode === 'month' ? '每日預約場時' : '每月預約場時'} cats={FINANCE_CATEGORIES} buckets={buckets} series={hourSeries}
        format={(v) => String(v)} tooltipTitle={tooltipTitle}
        ariaLabel={`${periodLabel}預約場時長條圖，共 ${hours} 小時`} emptyText="這段期間沒有預約。" />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-blue-950 rounded-2xl border border-blue-800 p-4 sm:p-5 min-w-0">
          <h4 className="text-white font-bold mb-1">尖峰時段</h4>
          <p className="text-xs text-blue-400 mb-3">每格是該星期幾、該時段的預約場時合計，{isLightTheme() ? '顏色越深越熱門' : '顏色越亮越熱門'}。</p>
          <div className="overflow-x-auto">
            <table className="text-[10px] text-blue-300 tabular-nums border-separate" style={{ borderSpacing: 2 }}>
              <thead><tr><th></th>{hoursList.map(h => <th key={h} className="font-normal px-0.5">{parseInt(h, 10)}</th>)}</tr></thead>
              <tbody>
                {[1, 2, 3, 4, 5, 6, 0].map(wd => (
                  <tr key={wd}>
                    <th className="font-normal pr-1 text-right whitespace-nowrap">週{WEEKDAYS[wd]}</th>
                    {hoursList.map(h => {
                      const v = heat[wd][h] || 0;
                      return <td key={h} title={`週${WEEKDAYS[wd]} ${h}：${v} 場時`} className="w-6 h-6 rounded" style={{ background: heatColor(v), outline: v ? 'none' : '1px solid var(--chart-grid)', outlineOffset: -1 }}></td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-blue-950 rounded-2xl border border-blue-800 p-4 sm:p-5 min-w-0">
          <h4 className="text-white font-bold mb-3">預約最多的前 10 名</h4>
          {topPeople.length === 0 ? <p className="text-sm text-blue-400">這段期間沒有預約。</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-blue-100 tabular-nums">
                <thead><tr className="text-blue-300 text-xs text-left"><th className="py-1 pr-2">名稱</th><th className="py-1 pr-2">類型</th><th className="py-1 pr-2 text-right">次數</th><th className="py-1 pr-2 text-right">場時</th><th className="py-1 text-right">已確認訂金</th></tr></thead>
                <tbody>
                  {topPeople.map(p => {
                    const c = FINANCE_CATEGORIES.find(x => x.key === p.cat);
                    return (
                      <tr key={p.name} className="border-t border-blue-800/60">
                        <td className="py-1.5 pr-2 text-white break-all">{p.name}</td>
                        <td className="py-1.5 pr-2 whitespace-nowrap"><span className="inline-block w-2 h-2 rounded-sm mr-1.5" style={{ background: c.color }}></span>{c.label}</td>
                        <td className="py-1.5 pr-2 text-right">{p.count}</td>
                        <td className="py-1.5 pr-2 text-right">{p.hours}</td>
                        <td className="py-1.5 text-right">{p.deposit ? money(p.deposit) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <p className="text-xs text-blue-400 leading-relaxed">
        說明：「線上訂金」只計算客人自己線上預約、有填匯款後五碼並已確認的預約（每場地每小時 NT$100），依預約日期計入。暢打（學生、成人）、飲料與用品（逐項商品）是每天手動登記的金額，每天的紀錄保留當天的單價。「收入趨勢」固定顯示到今天為止的近一週或近一年，不受上方選的月份影響。
        週期預約的費用、現場收的場地費與尾款沒有記錄在系統裡，不在報表中。
        「場地使用率」＝預約場時 ÷ 可預約場時（營業時間 × 4 個場地，扣掉保留給暢打的時段），單月報表包含本月還沒到的日期。報表只讀取預約資料，不會修改任何預約。
      </p>
    </div>
  );
}

// ===================== 副管理員：每日登記（只能登記今天的飲料與羽球用品） =====================
// 透過 get_today_sales / save_today_sales（supabase/018_staff_daily_sales.sql）讀寫，看不到財務報表與暢打人數。
function DailySales() {
  const fieldCls = 'w-full bg-blue-900 border border-blue-700 rounded-lg p-2.5 text-white tabular-nums focus:outline-none focus:border-yellow-400';
  const toInt = (v) => (String(v).trim() === '' ? 0 : Number(v));
  let itemKey = 0;
  const newItem = (it = {}) => ({ k: `${Date.now()}-${itemKey++}-${Math.random()}`, category: 'shuttle', name: '', qty: '1', price: '', ...it });
  const [day, setDay] = useState('');
  const [counts, setCounts] = useState(() => Object.fromEntries(DRINK_TYPES.map(t => [t.key, 0])));
  const [prices, setPrices] = useState(() => Object.fromEntries(DRINK_TYPES.map(t => [t.key, String(t.defaultPrice)])));
  const [items, setItems] = useState([newItem()]);
  const [known, setKnown] = useState({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [missing, setMissing] = useState(false);
  const [saved, setSaved] = useState(false); // 今天已經有登記

  const load = async () => {
    const { data, error } = await db.rpc('get_today_sales');
    if (error) { setMissing(/get_today_sales|PGRST202|schema cache/.test(`${error.message} ${error.code}`)); if (!/get_today_sales|PGRST202|schema cache/.test(`${error.message} ${error.code}`)) setNotice(errorText(error)); return; }
    setMissing(false);
    setDay(data.date);
    const src = data.today || data.last_prices || {};
    setCounts(Object.fromEntries(DRINK_TYPES.map(t => [t.key, data.today ? data.today[`${t.key}_qty`] || 0 : 0])));
    setPrices(Object.fromEntries(DRINK_TYPES.map(t => [t.key, String(src[`${t.key}_price`] ?? t.defaultPrice)])));
    const rows = (data.items || []).map(it => newItem({ category: it.category, name: it.item_name, qty: String(it.quantity), price: String(it.unit_price) }));
    setItems(rows.length ? rows : [newItem()]);
    setKnown(Object.fromEntries((data.known_items || []).map(it => [it.item_name, it])));
    setSaved(!!data.today);
    setDirty(false);
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const touch = () => { setDirty(true); setNotice(''); };
  const step = (key, d) => { touch(); setCounts(c => ({ ...c, [key]: Math.min(1000, Math.max(0, (c[key] || 0) + d)) })); };
  const setItem = (k, patch) => { touch(); setItems(list => list.map(it => (it.k === k ? { ...it, ...patch } : it))); };
  const addItem = () => { touch(); setItems(list => [...list, newItem({ category: list.length ? list[list.length - 1].category : 'shuttle' })]); };
  const removeItem = (k) => { touch(); setItems(list => (list.length > 1 ? list.filter(it => it.k !== k) : [newItem()])); };
  const changeName = (it, name) => {
    const kn = known[name.trim()];
    setItem(it.k, kn && it.price === '' ? { name, category: kn.category, price: String(kn.unit_price) } : { name });
  };
  const numField = (props) => <input type="text" inputMode="numeric" autoComplete="off" {...props} onChange={e => props.onChange(digitsOnly(e.target.value, props['data-max'] || 7))} className={`${fieldCls} ${props.className || ''}`} />;
  const filled = items.filter(it => it.name.trim() || it.price !== '');
  const drinksTotal = DRINK_TYPES.reduce((s, t) => s + (counts[t.key] || 0) * toInt(prices[t.key]), 0);
  const goodsTotal = filled.reduce((s, it) => s + toInt(it.qty) * toInt(it.price), 0);

  const save = async (e) => {
    e.preventDefault();
    if (DRINK_TYPES.some(t => toInt(prices[t.key]) > 10000)) { setNotice('飲料單價太大了，請再確認一次'); return; }
    const list = [];
    for (const [i, it] of filled.entries()) {
      const n = `第 ${i + 1} 項商品`;
      if (!it.name.trim()) { setNotice(`${n}請填商品名稱`); return; }
      if (it.price === '') { setNotice(`${n}（${it.name.trim()}）請填單價`); return; }
      if (toInt(it.qty) < 1) { setNotice(`${n}（${it.name.trim()}）數量至少 1`); return; }
      if (toInt(it.qty) > 1000 || toInt(it.price) > 1000000) { setNotice(`${n}（${it.name.trim()}）的數量或單價太大了，請再確認一次`); return; }
      list.push({ category: it.category, item_name: it.name.trim(), quantity: toInt(it.qty), unit_price: toInt(it.price) });
    }
    if (list.length > 100) { setNotice('一天最多登記 100 項商品'); return; }
    setBusy(true);
    const { error } = await db.rpc('save_today_sales', {
      p_items: list,
      ...Object.fromEntries(DRINK_TYPES.flatMap(t => [[`p_${t.key}_qty`, counts[t.key] || 0], [`p_${t.key}_price`, toInt(prices[t.key])]])),
    });
    setBusy(false);
    if (error) {
      setNotice(/save_today_sales|PGRST202|schema cache/.test(`${error.message} ${error.code}`) ? '資料庫還沒有每日登記功能，請主管理員先在 Supabase 執行 018_staff_daily_sales.sql' : errorText(error));
      return;
    }
    await load();
    setNotice(`已儲存今天（${day}）的登記：飲料 ${money(drinksTotal)}，用品 ${list.length} 項 ${money(goodsTotal)}`);
  };

  return (
    <form onSubmit={save} className="bg-blue-950 rounded-2xl border border-blue-800 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-white font-bold text-lg"><i className="fas fa-cash-register text-yellow-500 mr-2"></i>今天的飲料與用品登記{day && <span className="text-blue-300 font-normal text-sm ml-2">{day}</span>}</h3>
        <p className="text-xs text-blue-400">只能登記今天；以前的帳由主管理員修改</p>
      </div>
      {missing && <p className="text-sm text-yellow-300 bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-3">資料庫還沒有每日登記功能，請主管理員先在 Supabase 執行 018_staff_daily_sales.sql。</p>}
      {dirty && <p className="text-xs font-bold text-yellow-300"><i className="fas fa-circle-exclamation mr-1"></i>有還沒儲存的修改，記得按下面的「{saved ? '更新今天的登記' : '儲存'}」</p>}
      <fieldset className="border border-blue-800 rounded-xl p-3">
        <legend className="px-1 text-sm font-bold text-white">飲料</legend>
        <div className="divide-y divide-blue-800/60">
          {DRINK_TYPES.map(t => {
            const n = counts[t.key] || 0;
            return (
              <div key={t.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                <span className="w-10 text-sm font-bold text-blue-100">{t.label}</span>
                <div className="flex items-center">
                  <button type="button" onClick={() => step(t.key, -1)} disabled={n === 0} aria-label={`${t.label}減 1`} className="w-11 h-11 rounded-l-lg bg-blue-900 border border-blue-700 text-blue-200 hover:bg-blue-800 disabled:opacity-40"><i className="fas fa-minus"></i></button>
                  <output aria-live="polite" aria-label={`${t.label}數量`} className="w-14 h-11 flex items-center justify-center border-y border-blue-700 bg-blue-950 text-xl font-extrabold text-white tabular-nums">{n}</output>
                  <button type="button" onClick={() => step(t.key, 1)} disabled={n >= 1000} aria-label={`${t.label}加 1`} className="w-11 h-11 rounded-r-lg bg-yellow-500 text-ink hover:bg-yellow-400 disabled:opacity-40"><i className="fas fa-plus"></i></button>
                </div>
                <span className="ml-auto sm:order-last text-sm text-white font-bold tabular-nums whitespace-nowrap">{money(n * toInt(prices[t.key]))}</span>
                <div className="basis-full sm:basis-auto flex items-center gap-2 pl-[3.25rem] sm:pl-0">
                  <span className="text-sm text-blue-300 whitespace-nowrap">{t.unit} × 單價</span>
                  <div className="w-20">{numField({ 'aria-label': `${t.label}單價（元）`, placeholder: '0', 'data-max': 5, value: prices[t.key], onChange: v => { touch(); setPrices(p => ({ ...p, [t.key]: v })); } })}</div>
                  <span className="text-sm text-blue-300">元</span>
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-blue-400 mt-2">賣出一瓶就按一下 ＋，按錯了按 －。</p>
      </fieldset>
      <fieldset className="border border-blue-800 rounded-xl p-3">
        <legend className="px-1 text-sm font-bold text-white">羽球用品銷售</legend>
        <datalist id="staff-goods-names">{Object.keys(known).sort().map(n => <option key={n} value={n} />)}</datalist>
        <div className="space-y-3">
          {items.map((it, i) => {
            const lab = `block text-xs text-blue-300 mb-1 ${i ? 'sm:sr-only' : ''}`;
            const sub = it.price === '' ? '' : (toInt(it.qty) * toInt(it.price)).toLocaleString('zh-TW');
            return (
              <div key={it.k} className="grid grid-cols-12 gap-2 items-end pb-3 border-b border-blue-800/60 last:border-0 last:pb-0 sm:pb-0 sm:border-0">
                <div className="col-span-4 sm:col-span-2">
                  <label htmlFor={`staff-cat-${it.k}`} className={lab}>分類</label>
                  <select id={`staff-cat-${it.k}`} value={it.category} onChange={e => setItem(it.k, { category: e.target.value })} className={`${fieldCls} px-1.5`}>
                    {GOODS_TYPES.map(g => <option key={g.key} value={g.key}>{g.label}</option>)}
                  </select>
                </div>
                <div className="col-span-8 sm:col-span-4">
                  <label htmlFor={`staff-name-${it.k}`} className={lab}>商品名稱</label>
                  <input id={`staff-name-${it.k}`} type="text" list="staff-goods-names" maxLength={60} placeholder="例：YONEX AS-05" value={it.name} onChange={e => changeName(it, e.target.value)} className={fieldCls} />
                </div>
                <div className="col-span-3 sm:col-span-1">
                  <label htmlFor={`staff-qty-${it.k}`} className={lab}>數量</label>
                  {numField({ id: `staff-qty-${it.k}`, 'data-max': 4, value: it.qty, onChange: v => setItem(it.k, { qty: v }) })}
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <label htmlFor={`staff-price-${it.k}`} className={lab}>單價（元）</label>
                  {numField({ id: `staff-price-${it.k}`, placeholder: '0', value: it.price, onChange: v => setItem(it.k, { price: v }) })}
                </div>
                <div className="col-span-3 sm:col-span-2">
                  <span className={lab}>小計</span>
                  <p className="py-2.5 text-white tabular-nums text-right whitespace-nowrap">{sub || '—'}</p>
                </div>
                <div className="col-span-2 sm:col-span-1 text-right">
                  <button type="button" onClick={() => removeItem(it.k)} aria-label={`移除第 ${i + 1} 項商品`} className="w-10 h-[42px] rounded-lg bg-blue-900 border border-blue-700 text-blue-300 hover:bg-red-700 hover:text-white hover:border-red-600"><i className="fas fa-xmark"></i></button>
                </div>
              </div>
            );
          })}
        </div>
        <button type="button" onClick={addItem} className="mt-3 px-3 py-2 rounded-lg text-sm font-bold bg-blue-800 text-blue-100 border border-blue-600 hover:bg-blue-700"><i className="fas fa-plus mr-1 text-[13px]"></i> 新增商品</button>
        <p className="text-xs text-blue-400 mt-2">輸入以前賣過的商品名稱時可以直接選，會帶入上次的分類與單價。沒有賣東西就留空。</p>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-blue-200 tabular-nums">飲料 <span className="text-white font-bold">{money(drinksTotal)}</span>　＋ 用品 <span className="text-white font-bold">{money(goodsTotal)}</span></p>
        <button type="submit" disabled={busy || missing || !day} className="px-6 py-2.5 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400 disabled:opacity-50">{busy ? '儲存中…' : saved ? '更新今天的登記' : '儲存'}</button>
      </div>
      {notice && <p className="text-sm text-blue-100 bg-blue-900 border border-blue-700 rounded-lg p-3" role="status">{notice}</p>}
    </form>
  );
}

function App() {
  const [theme, setTheme] = useState(() => (isLightTheme() ? 'light' : 'dark'));
  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('champion-theme', next); } catch (e) { /* 無痕模式等情況存不了，只影響下次開啟 */ }
    setTheme(next);
  };
  const PILL = 'text-xs font-medium px-3 py-2 sm:py-1.5 rounded-full border border-blue-600 bg-blue-800 text-white hover:bg-blue-700';
  const themeButton = (extra = '', look = PILL, iconOnly = false) => (
    <button type="button" onClick={toggleTheme} aria-label={theme === 'light' ? '切換成黑夜模式' : '切換成白天模式'} title={theme === 'light' ? '切換成黑夜模式' : '切換成白天模式'}
      className={`flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${look} ${extra}`}>
      <i className={`fas ${theme === 'light' ? 'fa-moon' : 'fa-sun'} text-[14px]`}></i>{!iconOnly && (theme === 'light' ? ' 黑夜' : ' 白天')}
    </button>
  );
  const [view, setView] = useState(!IS_ADMIN_PAGE ? 'booking' : OPENED_FROM_RESET_LINK ? 'reset-password' : 'admin-login'); // 'booking', 'done', 'schedule', 'lookup', 'admin-login', 'admin-panel', 'reset-password'

  const [step, setStep] = useState(1);
  const [showTerms, setShowTerms] = useState(false);
  const [agreedTerms, setAgreedTerms] = useState(false);

  // 記住上次填寫的姓名、電話與匯款後五碼，下次預約與查詢自動帶入（只存在這台裝置）
  const loadContact = () => {
    try { return { name: '', phone: '', code: '', ...JSON.parse(localStorage.getItem('champion_contact')) }; }
    catch (e) { return { name: '', phone: '', code: '' }; }
  };
  const saveContact = (contact) => {
    try { localStorage.setItem('champion_contact', JSON.stringify(contact)); } catch (e) {}
  };

  // 管理員只在目前這個分頁保持登入：關掉分頁或瀏覽器後要重新登入（主管理員在自己的裝置勾「保持登入」除外）
  const markMainSession = (on) => {
    try {
      if (on) sessionStorage.setItem('champion_main_session', '1');
      else sessionStorage.removeItem('champion_main_session');
    } catch (e) {}
  };
  // 主管理員在自己的電腦或手機勾「保持登入」：這台裝置關掉瀏覽器也不會登出，並記住 Email
  const isTrustedDevice = () => {
    try { return localStorage.getItem('champion_main_trusted') === '1'; } catch (e) { return false; }
  };
  const setTrustedDevice = (on) => {
    try {
      if (on) localStorage.setItem('champion_main_trusted', '1');
      else localStorage.removeItem('champion_main_trusted');
    } catch (e) {}
  };
  const hasMainSession = (role) => {
    if (role === 'main' && isTrustedDevice()) return true;
    try { return sessionStorage.getItem('champion_main_session') === '1'; } catch (e) { return false; }
  };

  // 記住這台裝置上次登入後台的副管理員 Email，之後只需輸入密碼（主管理員不記住）
  const loadAdminEmail = () => {
    try { return localStorage.getItem('champion_admin_email') || ''; } catch (e) { return ''; }
  };
  const saveAdminEmail = (email) => {
    try {
      if (email) localStorage.setItem('champion_admin_email', email);
      else localStorage.removeItem('champion_admin_email');
    } catch (e) {}
  };

  // === 預約與後台狀態 ===
  const emptyBooking = () => {
    const { name, phone } = loadContact();
    return { date: '', times: [], court: [], name, phone, transferCode: '' };
  };
  const [bookingData, setBookingData] = useState(emptyBooking);
  const [lastBooking, setLastBooking] = useState(null);
  const [lookupPhone, setLookupPhone] = useState(() => loadContact().phone);
  const [lookupCode, setLookupCode] = useState(() => loadContact().code);
  const [lookupName, setLookupName] = useState(() => loadContact().name);
  const [lookupResults, setLookupResults] = useState(null); // null = 尚未查詢
  const [lookupBusy, setLookupBusy] = useState(false);
  const [slots, setSlots] = useState([]); // 公開的場地佔用格 { date, time, court }
  const [adminBookings, setAdminBookings] = useState([]); // 管理員才讀得到的完整預約
  const [openPlayOverrides, setOpenPlayOverrides] = useState({}); // { 'YYYY-MM-DD': ['1', '2'] }
  const [openPlayTimeOverrides, setOpenPlayTimeOverrides] = useState({}); // { 'YYYY-MM-DD': ['12:00', '13:00', …] } 當天暢打時段改過
  const [opTimesSupported, setOpTimesSupported] = useState(null); // null = 不確定（還沒有任何調整紀錄）
  const [dataLoaded, setDataLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [adminEmail, setAdminEmail] = useState(loadAdminEmail);
  const [rememberedEmail, setRememberedEmail] = useState(loadAdminEmail);
  const [adminPassword, setAdminPassword] = useState('');
  const [keepLoggedIn, setKeepLoggedIn] = useState(isTrustedDevice);
  const [loginError, setLoginError] = useState('');
  const [resetMode, setResetMode] = useState(false);
  const [authNotice, setAuthNotice] = useState(RESET_LINK_EXPIRED ? '重設密碼的連結已失效或已使用過，請重新寄送。' : '');
  const [authBusy, setAuthBusy] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [newPassword2, setNewPassword2] = useState('');
  const [pwdNotice, setPwdNotice] = useState('');
  const [admins, setAdmins] = useState([]);
  const [subEmail, setSubEmail] = useState('');
  const [subPassword, setSubPassword] = useState('');
  const [subBusy, setSubBusy] = useState(false);
  const [pwdEditEmail, setPwdEditEmail] = useState(null); // 正在改密碼的副管理員
  const [pwdEditValue, setPwdEditValue] = useState('');
  const [adminTab, setAdminTab] = useState('list'); // 'list', 'calendar', 'customers', 'openplay', 'settings'
  const [listFilter, setListFilter] = useState('all');
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerTab, setCustomerTab] = useState('walkin'); // 客人名單分頁：'walkin' 臨打、'bulk' 週期、'coach' 教練
  // 客人名單的刪除按鈕平常藏起來，打開「刪除模式」才出現；離開客人名單就自動關掉（防止誤觸）
  const [deleteMode, setDeleteMode] = useState(false);
  useEffect(() => { setDeleteMode(false); }, [adminTab]);
  const [customerCategories, setCustomerCategories] = useState({}); // { 客人識別: 'coach' 一般教練 | 'resident' 駐館教練 }
  const [expandedPhone, setExpandedPhone] = useState(null);
  const lastTapRef = useRef({ phone: null, at: 0 }); // 客人名單、預約列表「點兩下」展開（滑鼠與手機觸控都適用）
  const [openDates, setOpenDates] = useState({}); // 預約列表中展開的日期 { 'YYYY-MM-DD': true }
  // 同一個項目在 0.45 秒內點兩次才算「點兩下」
  const isDoubleTap = (key) => {
    const now = Date.now();
    const last = lastTapRef.current;
    if (last.phone === key && now - last.at < 450) {
      lastTapRef.current = { phone: null, at: 0 };
      return true;
    }
    lastTapRef.current = { phone: key, at: now };
    return false;
  };
  const toggleDate = (date) => setOpenDates(prev => ({ ...prev, [date]: !prev[date] }));

  const [currentAdmin, setCurrentAdmin] = useState(null); // { role: 'main' | 'sub', email }
  const [shop, setShop] = useState(DEFAULT_SHOP);
  const [shopForm, setShopForm] = useState(DEFAULT_SHOP);
  // 使用條款：資料庫有存（後台改過）就用資料庫的，沒有就用程式內建的
  const [customTerms, setCustomTerms] = useState(null); // { text, updated } 或 null
  const [termsForm, setTermsForm] = useState('');
  const [termsNotice, setTermsNotice] = useState('');
  const [termsPreview, setTermsPreview] = useState(null);
  const [shopNotice, setShopNotice] = useState('');
  const adminRef = useRef(null);
  adminRef.current = currentAdmin;

  // 新預約桌面通知：後台開著（可以縮小或切到其他分頁）時，有客人新預約要確認就跳通知並響一聲
  const notifySupported = typeof window !== 'undefined' && 'Notification' in window;
  const readNotifyPref = () => { try { return localStorage.getItem('champion-notify') === 'on'; } catch { return false; } };
  const [notifyOn, setNotifyOn] = useState(() => notifySupported && Notification.permission === 'granted' && readNotifyPref());
  const notifyOnRef = useRef(notifyOn);
  notifyOnRef.current = notifyOn;
  const seenBookingIds = useRef(null); // 已經看過的預約 id；第一次讀取時只記錄、不通知
  const audioCtx = useRef(null);
  const beep = () => {
    try {
      if (!audioCtx.current) audioCtx.current = new (window.AudioContext || window.webkitAudioContext)();
      const ctx = audioCtx.current;
      if (ctx.state === 'suspended') ctx.resume();
      [0, 0.25].forEach(delay => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
        gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + delay + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.2);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + delay);
        osc.stop(ctx.currentTime + delay + 0.22);
      });
    } catch { /* 沒有聲音也不影響通知 */ }
  };
  const baseTitle = useRef(typeof document !== 'undefined' ? document.title : '');
  const notifyNewBookings = (fresh) => {
    // 分頁標題顯示數字，切回後台時恢復
    if (document.visibilityState !== 'visible') {
      const n = (parseInt((document.title.match(/^\((\d+)\)/) || [])[1], 10) || 0) + fresh.length;
      document.title = `(${n}) 新預約待確認 - ${baseTitle.current}`;
    }
    if (!notifyOnRef.current || !notifySupported || Notification.permission !== 'granted') return;
    beep();
    const show = (title, body, tag) => {
      try {
        const n = new Notification(title, { body, tag, requireInteraction: true });
        n.onclick = () => { window.focus(); setAdminTab('list'); setListFilter('pending'); n.close(); };
      } catch { /* 部分瀏覽器不允許直接建立通知 */ }
    };
    if (fresh.length > 3) {
      show(`冠軍羽球館：${fresh.length} 筆新預約待確認`, '點這裡打開後台確認匯款', 'champion-new-bookings');
    } else {
      fresh.forEach(b => show('冠軍羽球館：新預約待確認',
        `${b.name}　${b.date}　${b.times.map(displayTime).join('、')}　第 ${b.court.join(', ')} 場${b.transferCode ? `\n匯款後五碼 ${b.transferCode}` : ''}`,
        `champion-booking-${b.id}`));
    }
  };
  useEffect(() => {
    const restore = () => { if (document.visibilityState === 'visible') document.title = baseTitle.current; };
    document.addEventListener('visibilitychange', restore);
    window.addEventListener('focus', restore);
    return () => { document.removeEventListener('visibilitychange', restore); window.removeEventListener('focus', restore); };
  }, []);
  const toggleNotify = async () => {
    if (notifyOn) {
      setNotifyOn(false);
      try { localStorage.setItem('champion-notify', 'off'); } catch { /* 無法記住也沒關係 */ }
      return;
    }
    if (!notifySupported) { alert('這個瀏覽器不支援桌面通知，請用電腦版的 Chrome 或 Edge 打開後台。'); return; }
    if (Notification.permission === 'denied') {
      alert('瀏覽器目前封鎖了這個網站的通知。\n\n請點網址列左邊的鎖頭（或設定）圖示 → 通知 → 改成「允許」，重新整理後再按一次這個按鈕。');
      return;
    }
    const result = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (result !== 'granted') { alert('沒有允許通知，所以還不能跳出提醒。'); return; }
    setNotifyOn(true);
    notifyOnRef.current = true;
    try { localStorage.setItem('champion-notify', 'on'); } catch { /* 無法記住也沒關係 */ }
    beep();
    try { new Notification('冠軍羽球館：通知已開啟', { body: '後台開著時（可以縮小視窗），有新預約要確認就會跳出這樣的通知。', tag: 'champion-notify-test' }); } catch { /* 忽略 */ }
  };

  // 管理員看完整預約；客人只看得到哪幾格有人訂（不含姓名電話）
  const bookings = currentAdmin
    ? adminBookings
    : slots.map((s, i) => ({ id: `slot-${i}`, date: s.date, times: [s.time], court: [s.court] }));

  const getLocalDateString = (dateObj) => {
    const offset = dateObj.getTimezoneOffset() * 60000;
    return new Date(dateObj.getTime() - offset).toISOString().split('T')[0];
  };
  const today = new Date();
  const todayString = getLocalDateString(today);
  const [scheduleDate, setScheduleDate] = useState(todayString);

  const loadPublic = async () => {
    const [slotRes, opRes] = await Promise.all([
      fetchAll(() => db.from('booking_slots').select('date, time, court').gte('date', todayString).lte('date', maxDateString)),
      fetchAll(() => db.from('open_play_overrides').select('*')),
    ]);
    if (slotRes.error || opRes.error) {
      setLoadError('無法連線到預約系統，請檢查網路後重新整理頁面。');
      return;
    }
    setLoadError('');
    setSlots(slotRes.data);
    setOpenPlayOverrides(Object.fromEntries(opRes.data.map(r => [r.date, r.courts])));
    // 暢打時段的調整（還沒執行 024 時沒有 times 欄位）
    setOpTimesSupported(opRes.data.length === 0 ? opTimesSupported : opRes.data.some(r => 'times' in r));
    setOpenPlayTimeOverrides(Object.fromEntries(opRes.data.filter(r => Array.isArray(r.times) && r.times.length > 0).map(r => [r.date, r.times])));
    setDataLoaded(true);
    // 店家資訊讀不到時沿用預設值，不影響預約
    const { data: shopRow } = await db.from('shop_settings').select('*').eq('id', 1).maybeSingle();
    if (shopRow) {
      setShop(shopFromRow(shopRow));
      setCustomTerms(shopRow.terms_text && shopRow.terms_text.trim() ? { text: shopRow.terms_text, updated: shopRow.terms_updated } : null);
    }
  };

  const loadAdmin = async () => {
    // 副管理員：這台裝置被取消授權時登出
    if (adminRef.current?.role === 'sub') {
      const { data: role, error: roleError } = await db.rpc('admin_role');
      if (!roleError && !role) {
        await db.auth.signOut({ scope: 'local' });
        alert('這台電腦已經沒有副管理員權限（可能被取消授權），請聯絡主管理員。');
        return;
      }
    }
    const { data, error } = await fetchAll(() => db.from('bookings').select('*').order('date').order('id'));
    if (!error) {
      const rows = data.map(fromRow);
      // 客人自己預約、還沒確認的新預約（後台建立的單次與週期不通知）
      if (seenBookingIds.current) {
        const fresh = rows.filter(b => !seenBookingIds.current.has(b.id) && !b.isConfirmed && !b.isBulk && b.transferCode);
        if (fresh.length > 0) notifyNewBookings(fresh);
      }
      seenBookingIds.current = new Set(rows.map(b => b.id));
      setAdminBookings(rows);
    }
    // 教練標記（還沒執行 007_customer_categories.sql 時讀不到，當作沒有教練）
    const { data: cats } = await fetchAll(() => db.from('customer_categories').select('customer_key, category'));
    setCustomerCategories(Object.fromEntries((cats || []).map(r => [r.customer_key, r.category])));
  };

  const refreshAll = () => {
    loadPublic();
    if (adminRef.current) loadAdmin();
  };

  // 確認登入的帳號是管理員，才進入後台
  const enterAdmin = async (goToPanel) => {
    // 副管理員在沒授權的裝置：回傳 'unapproved'（還沒執行 019 時改用 admin_role）
    let { data: role, error } = await db.rpc('admin_login_status');
    if (error && /admin_login_status|PGRST202/.test(`${error.message} ${error.code}`)) ({ data: role, error } = await db.rpc('admin_role'));
    if (role === 'sub_unapproved') {
      await db.auth.signOut({ scope: 'local' });
      return 'unapproved';
    }
    if (error || !role) {
      await db.auth.signOut({ scope: 'local' });
      return false;
    }
    const { data: { user } } = await db.auth.getUser();
    const admin = { role, email: user?.email || '' };
    adminRef.current = admin;
    setCurrentAdmin(admin);
    loadAdmin();
    if (goToPanel) {
      setView('admin-panel');
      setAdminTab('list');
    }
    return true;
  };

  useEffect(() => {
    loadPublic();
    // 後台：這台裝置之前登入過就直接進入（從重設密碼連結回來時另外處理）
    if (IS_ADMIN_PAGE && !OPENED_FROM_RESET_LINK) {
      db.auth.getSession().then(async ({ data }) => {
        if (!data.session) return;
        const { data: role } = await db.rpc('admin_role');
        // 上次的登入不延續到新的分頁或重新開啟的瀏覽器（主管理員勾「保持登入」的裝置除外）
        if (!hasMainSession(role)) {
          await db.auth.signOut({ scope: 'local' });
          return;
        }
        enterAdmin(true);
      });
    }
    const { data: authSub } = db.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') setView('reset-password');
      // 在其他分頁登出（或登入失效）時，這個分頁也回到登入畫面
      if (event === 'SIGNED_OUT' && IS_ADMIN_PAGE) {
        adminRef.current = null;
        setCurrentAdmin(null);
        setAdminBookings([]);
        setView(prev => (prev === 'reset-password' ? prev : 'admin-login'));
      }
    });

    // 有人預約、管理員修改時即時更新；另外定時與切回頁面時再同步一次
    // 後台每次同步會讀全部預約，所以改成 5 分鐘一次以節省 Supabase 流量（有變動時仍即時更新）；客人網頁只讀兩週內的場地，維持 1 分鐘
    let timer = null;
    const refreshSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(refreshAll, 300);
    };
    const channel = db.channel('booking-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'booking_slots' }, refreshSoon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, refreshSoon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'open_play_overrides' }, refreshSoon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shop_settings' }, refreshSoon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customer_categories' }, refreshSoon)
      .subscribe();
    const poll = setInterval(refreshSoon, IS_ADMIN_PAGE ? 5 * 60000 : 60000);
    // 手機切到其他 App 再回來時，連線多半已被系統切斷：馬上重新連線並更新場地資料
    const onVisible = () => { if (document.visibilityState === 'visible') refreshSoon(); };
    window.addEventListener('focus', refreshSoon);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      authSub.subscription.unsubscribe();
      db.removeChannel(channel);
      clearInterval(poll);
      clearTimeout(timer);
      window.removeEventListener('focus', refreshSoon);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const [showBulkModal, setShowBulkModal] = useState(false);
  // 後台新增預約：mode 'single' 單次（指定一天）、'bulk' 週期（每週同一時段）
  const emptyAdminBooking = () => ({ mode: 'single', name: '', phone: '', startDate: '', weeks: 4, customWeeks: false, payer: 'paid', times: [], courts: [] });
  const [bulkData, setBulkData] = useState(emptyAdminBooking);
  const [bulkConflicts, setBulkConflicts] = useState([]);
  const maxDateObj = new Date(today);
  maxDateObj.setDate(maxDateObj.getDate() + BOOKING_DAYS);
  const maxDateString = getLocalDateString(maxDateObj);

  const [calendarDate, setCalendarDate] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedGridDate, setSelectedGridDate] = useState(todayString);
  const [opManageDate, setOpManageDate] = useState(todayString);
  const [editingOpCourts, setEditingOpCourts] = useState([]);
  const [editingOpRange, setEditingOpRange] = useState({ start: 13, end: 17 }); // 暢打時段：start 點到 end 點

  const displayTime = (timeVal) => {
    const h = parseInt(timeVal.split(':')[0], 10);
    return `${h.toString().padStart(2, '0')}:00 - ${(h + 1).toString().padStart(2, '0')}:00`;
  };

  const allTimeSlots = [];
  for (let h = 7; h <= 21; h++) { allTimeSlots.push(`${h.toString().padStart(2, '0')}:00`); }

  const getOpenPlayCourts = (dateString) => {
    if (!dateString) return [];
    // 若有主管理員手動調整的覆蓋紀錄，優先使用 (包含空陣列 []，代表包場模式取消暢打)
    if (openPlayOverrides[dateString] !== undefined) return openPlayOverrides[dateString];

    const day = new Date(dateString).getDay();
    // 平日 (週一~週五) 預設保留第 2、3 場地（與 supabase/008_open_play_weekday_courts.sql 一致）
    if (day >= 1 && day <= 5) return ["2", "3"];
    // 假日 (週六、日) 預設保留第 2, 3, 4 場地
    return ["2", "3", "4"];
  };

  // 程式預設的暢打時段（後台沒調整時）
  const defaultOpenPlayTimes = (dateString) => {
    const day = new Date(dateString).getDay();
    if (day >= 1 && day <= 5) return ["13:00", "14:00", "15:00", "16:00"]; // 平日 13-17（與 supabase/020 一致）
    return ["18:00", "19:00", "20:00", "21:00"]; // 假日 18-22
  };
  const getOpenPlayTimes = (dateString) => {
    if (openPlayTimeOverrides[dateString]) return openPlayTimeOverrides[dateString];
    return defaultOpenPlayTimes(dateString);
  };

  // 暢打時段 ↔ 開始、結束的整點
  const rangeOfTimes = (times) => { const hs = times.map(t => parseInt(t, 10)); return { start: Math.min(...hs), end: Math.max(...hs) + 1 }; };
  const timesOfRange = ({ start, end }) => Array.from({ length: Math.max(0, end - start) }, (_, i) => `${pad2(start + i)}:00`);
  const openOpManage = (date) => { setEditingOpCourts(getOpenPlayCourts(date)); setEditingOpRange(rangeOfTimes(getOpenPlayTimes(date))); };

  const isCourtBlockedByOpenPlay = (dateStr, timeStr, courtStr) => {
    const opTimes = getOpenPlayTimes(dateStr);
    const opCourts = getOpenPlayCourts(dateStr);
    return opTimes.includes(timeStr) && opCourts.includes(courtStr);
  };

  const getAvailableTimes = (dateString) => {
    if (!dateString) return [];
    const date = new Date(dateString);
    const day = date.getDay();
    const isWeekend = day === 0 || day === 6;
    const startHour = isWeekend ? 7 : 9;
    const endHour = 22;

    const times = [];
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    const currentHour = now.getHours();

    for (let h = startHour; h < endHour; h++) {
      const timeString = `${h.toString().padStart(2, '0')}:00`;
      const isPast = isToday && h <= currentHour;
      times.push({ label: displayTime(timeString), value: timeString, isPast: isPast });
    }
    return times;
  };

  const isTimeFullyBooked = (timeValue) => {
    let blockedCount = 0;
    [1, 2, 3, 4].forEach(c => {
      if (isCourtBlockedByOpenPlay(bookingData.date, timeValue, c.toString())) {
        blockedCount++;
      }
    });

    const bookedCourtsForTime = [];
    bookings.forEach(b => {
      if (b.date === bookingData.date && b.times.includes(timeValue)) {
        b.court.forEach(c => bookedCourtsForTime.push(c));
      }
    });

    return new Set(bookedCourtsForTime).size + blockedCount >= 4;
  };

  const isCourtAvailable = (courtIndex) => {
    const courtStr = courtIndex.toString();
    // 檢查是否被暢打保留
    for (const t of bookingData.times) {
      if (isCourtBlockedByOpenPlay(bookingData.date, t, courtStr)) return false;
    }
    // 檢查是否被他人預約
    return !bookings.some(b => b.date === bookingData.date && b.court.includes(courtStr) && b.times.some(t => bookingData.times.includes(t)));
  };

  const toggleTime = (timeValue) => {
    const updatedTimes = bookingData.times.includes(timeValue) ? bookingData.times.filter(t => t !== timeValue) : [...bookingData.times, timeValue];
    updatedTimes.sort((a, b) => parseInt(a) - parseInt(b));
    setBookingData({ ...bookingData, times: updatedTimes, court: [] });
  };

  const toggleCourt = (courtIndex) => {
    const courtStr = courtIndex.toString();
    const updatedCourts = bookingData.court.includes(courtStr) ? bookingData.court.filter(c => c !== courtStr) : [...bookingData.court, courtStr];
    updatedCourts.sort((a, b) => parseInt(a) - parseInt(b));
    setBookingData({ ...bookingData, court: updatedCourts });
  };

  const canProceed = () => {
    if (step === 1) return bookingData.date !== '';
    if (step === 2) return bookingData.times.length > 0;
    if (step === 3) return bookingData.court.length > 0;
    return true;
  };

  const isValidPhone = (phone) => /^09\d{8}$/.test(phone);
  const isValidTransferCode = (code) => /^\d{5}$/.test(code);

  const startBooking = () => {
    setBookingData(emptyBooking());
    setAgreedTerms(false);
    setStep(1);
    setView('booking');
  };

  const handleSubmit = async () => {
    if (!agreedTerms) { alert('請先勾選「我已閱讀並同意使用條款」'); return; }
    setSubmitting(true);
    // 網路太慢時最多等 30 秒，避免畫面一直停在「送出中」
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 30000);
    const { data, error } = await db.rpc('create_booking', {
      p_date: bookingData.date,
      p_times: bookingData.times,
      p_courts: bookingData.court,
      p_name: bookingData.name.trim(),
      p_phone: bookingData.phone,
      p_code: bookingData.transferCode,
    }).abortSignal(timeout.signal);
    clearTimeout(timer);
    setSubmitting(false);
    if (timeout.signal.aborted) {
      refreshAll();
      alert('網路回應太慢，系統可能已經收到你的預約。\n請先到「查詢預約」確認，查不到再重新送出。');
      return;
    }
    refreshAll();
    if (error) {
      alert(errorText(error));
      if (/SLOT_TAKEN|OPEN_PLAY|INVALID_SLOT/.test(error.message)) {
        setBookingData({ ...bookingData, court: [] });
        setStep(3);
      }
      return;
    }
    const newBooking = fromRow(data);
    saveContact({ name: newBooking.name, phone: newBooking.userPhone, code: newBooking.transferCode });
    setLookupPhone(newBooking.userPhone);
    setLookupCode(newBooking.transferCode);
    setLookupName(newBooking.name);
    setLookupResults(null);
    setLastBooking(newBooking);
    setView('done');
  };

  const lookupReady = lookupName.trim() !== '' && isValidPhone(lookupPhone) && isValidTransferCode(lookupCode);
  const runLookup = async (e) => {
    if (e) e.preventDefault();
    if (!lookupReady) return;
    setLookupBusy(true);
    const { data, error } = await db.rpc('lookup_bookings', { p_name: lookupName.trim(), p_phone: lookupPhone, p_code: lookupCode });
    setLookupBusy(false);
    if (error) {
      setLookupResults(null);
      alert(errorText(error));
      return;
    }
    setLookupResults(data.map(fromRow));
  };
  // 帶著上次的資料進入查詢頁時自動查一次
  useEffect(() => {
    if (view === 'lookup' && lookupReady && lookupResults === null) runLookup();
  }, [view]);
  // 進入最後一步就先連線並更新場地資料，按送出時不用從頭建立連線
  useEffect(() => {
    if (view === 'booking' && step === 4) loadPublic();
  }, [view, step]);

  const handleAdminLogin = async (e) => {
    e.preventDefault();
    setAuthBusy(true);
    setLoginError('');
    // 最多等 20 秒，避免畫面一直停在「登入中」
    const timeout = new Promise(resolve => setTimeout(() => resolve({ error: { status: 0, message: 'timeout', timedOut: true } }), 20000));
    const { error } = await Promise.race([db.auth.signInWithPassword({ email: adminEmail.trim(), password: adminPassword }), timeout]);
    if (error) {
      setAuthBusy(false);
      if (error.timedOut) {
        setLoginError('登入等候太久，請關掉其他開著的預約網頁分頁，重新整理後再試一次');
      } else if (error.status >= 500 || !error.status) {
        // 不是帳密錯誤，而是登入系統本身出錯（例如帳號資料不完整），保留代碼方便排查
        setLoginError(`登入系統發生錯誤，請截圖給維護人員（${error.status || '無回應'}：${error.message}）`);
      } else if (rememberedEmail) {
        setLoginError(`「${rememberedEmail}」的密碼錯誤。要登入其他帳號請按「換帳號」`);
      } else {
        setLoginError('Email 或密碼錯誤，請重新輸入');
      }
      return;
    }
    const ok = await enterAdmin(true);
    setAuthBusy(false);
    if (ok === 'unapproved') {
      setLoginError('副管理員只能在店裡授權過的電腦登入。請主管理員在這台電腦登入後台 → 設定 →「授權這台電腦」。');
      return;
    }
    if (!ok) {
      setLoginError('這個帳號沒有後台權限');
      return;
    }
    setAdminPassword('');
    setAuthNotice('');
    if (adminRef.current?.role === 'main' && keepLoggedIn) {
      // 主管理員在自己的裝置：保持登入並記住 Email
      setTrustedDevice(true);
      markMainSession(true);
      saveAdminEmail(adminEmail.trim() || rememberedEmail);
      setRememberedEmail(adminEmail.trim() || rememberedEmail);
    } else if (adminRef.current?.role === 'main') {
      // 主管理員在共用電腦：不記住 Email，關掉分頁就登出
      setTrustedDevice(false);
      markMainSession(true);
      saveAdminEmail('');
      setRememberedEmail('');
      setAdminEmail('');
    } else {
      // 副管理員：記住 Email，但關掉分頁就登出
      markMainSession(true);
      saveAdminEmail(adminEmail.trim());
      setRememberedEmail(adminEmail.trim());
    }
  };

  const switchAdminAccount = () => {
    saveAdminEmail('');
    setRememberedEmail('');
    setAdminEmail('');
    setAdminPassword('');
    setLoginError('');
  };

  const handleResetRequest = async (e) => {
    e.preventDefault();
    setAuthBusy(true);
    const { error } = await db.auth.resetPasswordForEmail(adminEmail.trim(), { redirectTo: window.location.origin + window.location.pathname });
    setAuthBusy(false);
    if (error) {
      setAuthNotice(error.status === 429 ? '寄送太頻繁，請過幾分鐘再試。' : '寄送失敗，請確認 Email 是否正確。');
      return;
    }
    setAuthNotice('如果這個 Email 是管理員帳號，重設密碼信已寄出，請到信箱點連結設定新密碼。');
  };

  const handlePasswordUpdate = async (e) => {
    e.preventDefault();
    if (newPassword.length < 8) { setPwdNotice('新密碼至少要 8 碼'); return; }
    if (newPassword !== newPassword2) { setPwdNotice('兩次輸入的新密碼不一樣'); return; }
    setAuthBusy(true);
    const { error } = await db.auth.updateUser({ password: newPassword });
    setAuthBusy(false);
    if (error) {
      const code = error.code || '';
      if (code === 'same_password' || /different from the old/i.test(error.message)) {
        setPwdNotice('新密碼不能和舊密碼相同');
      } else if (code === 'reauthentication_needed' || /reauthenticat/i.test(error.message)) {
        setPwdNotice('為了安全，Supabase 要求最近登入才能改密碼：請按「退出」重新登入後再改一次');
      } else if (code === 'weak_password' || /weak|should be at least|characters/i.test(error.message)) {
        setPwdNotice(`密碼強度不足，請換一組更長或更複雜的密碼（${error.message}）`);
      } else if (code === 'session_not_found' || error.status === 401 || error.status === 403) {
        setPwdNotice('登入已過期，請按「退出」重新登入後再改一次');
      } else {
        // 其他原因：顯示代碼方便排查
        setPwdNotice(`密碼更新失敗，請截圖給維護人員（${error.status || '無回應'}：${code || error.message}）`);
      }
      return;
    }
    setNewPassword('');
    setNewPassword2('');
    setPwdNotice('密碼已更新，下次登入請用新密碼');
    if (view === 'reset-password') {
      window.history.replaceState(null, '', window.location.pathname);
      const ok = await enterAdmin(true);
      if (ok !== true) { setView('admin-login'); if (ok === 'unapproved') setLoginError('密碼已更新。副管理員只能在店裡授權過的電腦登入，請到那台電腦用新密碼登入。'); }
      else markMainSession(true);
    }
  };

  const handleAdminLogout = async () => {
    markMainSession(false);
    // 按「退出」：這台裝置不再保持主管理員登入（Email 仍記住，下次只要輸入密碼）
    setTrustedDevice(false);
    setKeepLoggedIn(false);
    await db.auth.signOut({ scope: 'local' });
    adminRef.current = null;
    setCurrentAdmin(null);
    setAdminBookings([]);
    setListFilter('all');
    setView('admin-login');
  };

  const loadAdmins = async () => {
    const { data, error } = await db.rpc('list_admins');
    if (!error) setAdmins(data);
    // 資料庫用量（supabase/013_database_usage.sql；還沒執行就不顯示）
    const usage = await db.rpc('database_usage');
    setDbUsage(usage.error ? null : usage.data);
    loadDevices();
  };
  const [dbUsage, setDbUsage] = useState(null);

  // 授權副管理員可以使用的電腦（supabase/019_sub_admin_devices.sql）
  const [devices, setDevices] = useState(undefined); // undefined = 讀取中、null = 還沒執行 019
  const [deviceLabel, setDeviceLabel] = useState('櫃台電腦');
  const [deviceNotice, setDeviceNotice] = useState('');
  const loadDevices = async () => {
    const { data, error } = await db.from('admin_devices').select('token, label, created_at').order('created_at');
    setDevices(error ? null : data);
  };
  const approveThisDevice = async () => {
    if (!DEVICE_TOKEN) { setDeviceNotice('這個瀏覽器不能保存裝置代碼（可能是無痕模式），請用一般視窗打開後台再授權。'); return; }
    if (Array.isArray(devices) && devices.length >= MAX_DEVICES && !devices.some(d => d.token === DEVICE_TOKEN)) {
      setDeviceNotice(`最多只能授權 ${MAX_DEVICES} 台電腦，請先取消一台不用的，再授權這台。`); return;
    }
    const label = deviceLabel.trim().slice(0, 30) || '公用電腦';
    const { error } = await db.from('admin_devices').upsert({ token: DEVICE_TOKEN, label });
    if (error && /DEVICE_LIMIT/.test(error.message || '')) { setDeviceNotice(`最多只能授權 ${MAX_DEVICES} 台電腦，請先取消一台不用的，再授權這台。`); loadDevices(); return; }
    if (error) { setDeviceNotice(/admin_devices/.test(error.message || '') ? '資料庫還沒有這個功能，請先在 Supabase 執行 019_sub_admin_devices.sql' : errorText(error)); return; }
    setDeviceNotice(`已授權這台電腦（${label}）。副管理員現在可以在這台電腦登入。`);
    loadDevices();
  };
  const revokeDevice = async (d) => {
    if (!window.confirm(`確定要取消授權「${d.label || '未命名'}」嗎？\n副管理員在那台電腦會被登出，之後不能再登入。`)) return;
    const { error } = await db.from('admin_devices').delete().eq('token', d.token);
    if (error) { setDeviceNotice(errorText(error)); return; }
    setDeviceNotice(`已取消授權「${d.label || '未命名'}」`);
    loadDevices();
  };

  const saveShop = async (e) => {
    e.preventDefault();
    const trimmed = Object.fromEntries(Object.entries(shopForm).map(([k, v]) => [k, v.trim()]));
    if (Object.values(trimmed).some(v => v === '')) { setShopNotice('每一欄都要填寫'); return; }
    const { data, error } = await db.from('shop_settings')
      .update({ bank_code: trimmed.bankCode, bank_name: trimmed.bankName, account_number: trimmed.accountNumber, contact_phone: trimmed.contactPhone })
      .eq('id', 1).select().maybeSingle();
    if (error || !data) { setShopNotice('儲存失敗，請確認資料庫已執行 002_shop_settings.sql，並以主管理員登入'); return; }
    setShop(shopFromRow(data));
    setShopNotice('已儲存，客人的預約頁面會立即顯示新資料');
  };

  const saveTerms = async () => {
    const text = termsForm.replace(/\r/g, '').trim();
    if (!text) { setTermsNotice('條款不能是空的；要回到原本的內容請按「還原成預設內容」'); return; }
    if (!confirm('確定要儲存使用條款嗎？\n\n儲存後客人的預約網頁會馬上顯示新的條款，版本日期改成今天。')) return;
    const { data, error } = await db.from('shop_settings').update({ terms_text: text, terms_updated: todayString }).eq('id', 1).select().maybeSingle();
    if (error || !data) {
      setTermsNotice(/terms_text|terms_updated|column/.test(error?.message || '') ? '資料庫還沒有這個功能，請先在 Supabase 執行 022_editable_terms.sql' : '儲存失敗，請以主管理員登入後再試一次');
      return;
    }
    setCustomTerms({ text: data.terms_text, updated: data.terms_updated });
    setTermsForm(data.terms_text);
    setTermsNotice('已儲存，客人的預約網頁會立即顯示新的條款');
  };

  // 資料庫還沒執行 004_sub_admin_accounts.sql 時的提示
  const subAdminErrorText = (error) => {
    const message = error?.message || '';
    if (/create_sub_admin|set_sub_admin_password/.test(message)) return '資料庫還沒有這個功能，請先在 Supabase 執行 004_sub_admin_accounts.sql';
    if (Object.keys(ERROR_MESSAGES).some(k => message.includes(k))) return errorText(error);
    return `操作失敗，請截圖給維護人員（${error?.code || ''}：${message || '無回應'}）`;
  };

  const createSubAdmin = async (e) => {
    e.preventDefault();
    if (subPassword.length < 8) { alert('密碼至少要 8 碼'); return; }
    setSubBusy(true);
    const { error } = await db.rpc('create_sub_admin', { p_email: subEmail.trim(), p_password: subPassword });
    setSubBusy(false);
    if (error) { alert(subAdminErrorText(error)); return; }
    alert(`已建立副管理員 ${subEmail.trim().toLowerCase()}，請把 Email 和密碼告訴員工。`);
    setSubEmail('');
    setSubPassword('');
    loadAdmins();
  };

  const saveSubAdminPassword = async (e) => {
    e.preventDefault();
    if (pwdEditValue.length < 8) { alert('密碼至少要 8 碼'); return; }
    setSubBusy(true);
    const { error } = await db.rpc('set_sub_admin_password', { p_email: pwdEditEmail, p_password: pwdEditValue });
    setSubBusy(false);
    if (error) { alert(subAdminErrorText(error)); return; }
    alert(`已更新 ${pwdEditEmail} 的密碼。`);
    setPwdEditEmail(null);
    setPwdEditValue('');
  };

  const revokeSubAdmin = async (email) => {
    if (!window.confirm(`確定要移除 ${email} 的副管理員權限嗎？`)) return;
    const { error } = await db.rpc('revoke_sub_admin', { p_email: email });
    if (error) { alert(errorText(error)); return; }
    loadAdmins();
  };

  // 預約的最後一個時段已經結束
  const isBookingOver = (b) => {
    const endHour = Math.max(...b.times.map(t => parseInt(t, 10))) + 1;
    return b.date < todayString || (b.date === todayString && endHour <= new Date().getHours());
  };

  // 週期預約整批取消：只取消還沒結束的場次，已經過去的紀錄保留
  const cancelSeries = async (name) => {
    if (currentAdmin?.role !== 'main') { alert('只有主管理員可以取消週期預約！'); return; }
    const targets = adminBookings
      .filter(b => b.isBulk && b.name.trim() === name.trim() && !isBookingOver(b))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (targets.length === 0) { alert(`「${name}」沒有還沒結束的週期預約。`); return; }
    const range = targets.length === 1 ? targets[0].date : `${targets[0].date} ～ ${targets[targets.length - 1].date}`;
    if (!window.confirm(`確定要取消「${name}」還沒打的全部週期預約嗎？\n\n共 ${targets.length} 筆（${range}）\n取消後這些時段/場地會釋出，已經過去的紀錄會保留。`)) return;
    const ids = targets.map(b => b.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await db.from('bookings').delete().in('id', ids.slice(i, i + 100));
      if (error) { alert(errorText(error)); refreshAll(); return; }
    }
    refreshAll();
    alert(`已取消「${name}」的 ${targets.length} 筆週期預約。`);
  };

  // 刪除已經過去的預約紀錄（客人名單用）：只有主管理員；不會影響其他預約
  // 週期預約選「每次來打再付」時，每一週先是未付款（is_confirmed = false），付了再打勾
  const isUnpaidBulk = (b) => b.isBulk && !b.isConfirmed;
  // 教練分類：'coach' 一般教練（週期訂場每次要在使用日前 3 天付訂金）、'resident' 駐館教練（不用訂金）
  const coachTypeOf = (b) => (b.isBulk ? customerCategories[`bulk:${b.name.trim()}`] : undefined);
  // 這筆預約在客人名單裡的位置（與客人名單、財務報表相同的分法）
  const customerKeyOf = (b) => (b.isBulk ? `bulk:${b.name.trim()}` : isValidPhone(b.userPhone || '') ? b.userPhone : `name:${b.name.trim()}`);
  // 教練授課：這筆預約本身被標成教練，或同名的週期／後台預約被標成教練，就算教練（只用來顯示與分類，訂金規則仍看 coachTypeOf）
  const lessonTypeOf = (key, name) => customerCategories[key] || customerCategories[`bulk:${name.trim()}`] || customerCategories[`name:${name.trim()}`];
  const bookingLessonType = (b) => lessonTypeOf(customerKeyOf(b), b.name);
  // 一般教練的訂金有沒有付：只有主管理員看得到、能確認
  const depositHidden = (b) => currentAdmin?.role !== 'main' && coachTypeOf(b) === 'coach';
  // 駐館教練不用確認、不用付款：不顯示打勾，也不算待確認
  const isResidentBooking = (b) => bookingLessonType(b) === 'resident';
  const COACH_DEPOSIT_DAYS = 3;
  const addDays = (dateStr, n) => { const [y, m, d] = dateStr.split('-').map(Number); return getLocalDateString(new Date(y, m - 1, d + n)); };
  // 一般教練的週期訂場：還沒付訂金、還沒打完的場次
  const needsCoachDeposit = (b) => isUnpaidBulk(b) && coachTypeOf(b) === 'coach' && b.date >= todayString;
  // 'waiting' 還沒到期限、'due' 今天是期限、'overdue' 過了期限（可取消）
  const depositState = (b) => {
    const deadline = addDays(b.date, -COACH_DEPOSIT_DAYS);
    return todayString < deadline ? 'waiting' : todayString === deadline ? 'due' : 'overdue';
  };
  const shortDate = (dateStr) => { const [, m, d] = dateStr.split('-').map(Number); return `${m}/${d}`; };
  // 未付款的週期預約在畫面上的文字與顏色
  const unpaidLabel = (b) => {
    if (depositHidden(b)) return { text: '一般教練', cls: 'text-blue-300' };
    if (coachTypeOf(b) === 'resident') return { text: '駐館教練', cls: 'text-blue-300' };
    if (coachTypeOf(b) === 'coach') {
      if (b.date < todayString) return { text: '打完未付訂金', cls: 'text-red-300' };
      const st = depositState(b);
      return st === 'waiting' ? { text: `訂金未付（${shortDate(addDays(b.date, -COACH_DEPOSIT_DAYS))} 前）`, cls: 'text-blue-300' }
        : st === 'due' ? { text: '今天要付訂金', cls: 'text-yellow-400' }
        : { text: '訂金逾期，可取消', cls: 'text-red-300' };
    }
    return { text: b.date < todayString ? '打完未付款' : '未付款', cls: b.date <= todayString ? 'text-red-300' : 'text-blue-300' };
  };
  // 過期未確認只算客人自己預約的；週期未付款是欠款紀錄，不放進「刪除過期未確認」
  const isExpiredUnconfirmed = (b) => !b.isConfirmed && !b.isBulk && isBookingOver(b);
  const deleteRecords = async (records, message) => {
    if (currentAdmin?.role !== 'main') { alert('只有主管理員可以刪除紀錄！'); return; }
    if (records.length === 0) return;
    if (!window.confirm(message)) return;
    const ids = records.map(b => b.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await db.from('bookings').delete().in('id', ids.slice(i, i + 100));
      if (error) { alert(errorText(error)); refreshAll(); return; }
    }
    refreshAll();
  };
  const deleteRecord = (b) => deleteRecords([b],
    `確定要刪除這筆紀錄嗎？\n\n${b.name}　${b.date}　第 ${b.court.join(', ')} 場　${b.times.map(displayTime).join('、')}\n${b.isConfirmed ? '已確認' : isUnpaidBulk(b) ? '未付款' : '待確認'}\n\n刪除後客人名單與財務報表都不會再算這筆，無法復原。`);

  const deleteBooking = async (id) => {
    if (currentAdmin?.role !== 'main') { alert('只有主管理員可以刪除預約！'); return; }
    if (!window.confirm('確定要刪除這筆預約嗎？刪除後該時段/場地將會釋出。')) return;
    const { error } = await db.from('bookings').delete().eq('id', id);
    if (error) alert(errorText(error));
    refreshAll();
  };

  // 移動預約（僅主管理員）：改日期、時段、場地；姓名、電話、後五碼、確認狀態都不變
  const [moveData, setMoveData] = useState(null); // { booking, date, times, courts }
  const [moveSaving, setMoveSaving] = useState(false);
  const openMove = (b) => setMoveData({ booking: b, date: b.date, times: [...b.times], courts: [...b.court] });
  // 新位置的某一格不能用的原因（自己原本的位置不算衝突）
  const moveCellIssue = (date, time, court) => {
    if (isCourtBlockedByOpenPlay(date, time, court)) return '暢打保留';
    const other = bookings.find(o => o.id !== moveData.booking.id && o.date === date && o.times.includes(time) && o.court.includes(court));
    return other ? `${other.name} 已預約` : '';
  };
  const moveConflicts = moveData && moveData.date
    ? moveData.times.flatMap(t => moveData.courts.map(c => {
        const issue = moveCellIssue(moveData.date, t, c);
        return issue ? `${displayTime(t)} 第 ${c} 場：${issue}` : null;
      })).filter(Boolean)
    : [];
  const sortSlots = (arr) => [...arr].sort((a, b) => parseInt(a) - parseInt(b));
  const moveUnchanged = moveData && moveData.date === moveData.booking.date
    && sortSlots(moveData.times).join() === sortSlots(moveData.booking.times).join()
    && sortSlots(moveData.courts).join() === sortSlots(moveData.booking.court).join();

  const moveCourtCountOk = moveData && moveData.courts.length === moveData.booking.court.length;
  const handleMove = async () => {
    if (currentAdmin?.role !== 'main') { alert('只有主管理員可以移動預約！'); return; }
    const { booking, date, times, courts } = moveData;
    if (!date || times.length === 0 || courts.length === 0) { alert('請選擇日期、時段與場地'); return; }
    if (!moveCourtCountOk) { alert(`原本訂 ${booking.court.length} 個場地，移動後也要選 ${booking.court.length} 個。`); return; }
    if (date < todayString) { alert('不能移到今天以前的日期'); return; }
    if (moveConflicts.length > 0 || moveUnchanged) return;
    const newTimes = sortSlots(times);
    const newCourts = sortSlots(courts);
    const describe = (d, ts, cs) => `${d}　${ts.map(displayTime).join('、')}　第 ${cs.join(', ')} 場`;
    if (!window.confirm(`確定要移動 ${booking.name} 的預約嗎？\n\n原本：${describe(booking.date, booking.times, booking.court)}\n改成：${describe(date, newTimes, newCourts)}\n\n記得通知客人新的時間與場地。`)) return;
    setMoveSaving(true);
    const { error } = await db.rpc('move_booking', { p_id: booking.id, p_date: date, p_times: newTimes, p_courts: newCourts });
    setMoveSaving(false);
    refreshAll();
    if (error) {
      if (/move_booking|PGRST202/.test(`${error.message} ${error.code}`)) {
        alert('資料庫還沒有移動預約功能，請先在 Supabase 執行 014_move_booking.sql');
      } else if (/INVALID_DATE/.test(error.message)) {
        alert('不能移到今天以前的日期');
      } else if (/COURT_COUNT/.test(error.message)) {
        alert(`原本訂 ${booking.court.length} 個場地，移動後也要選 ${booking.court.length} 個。`);
      } else if (/NOT_FOUND/.test(error.message)) {
        alert('找不到這筆預約，可能已經被刪除了。');
        setMoveData(null);
      } else {
        alert(errorText(error));
      }
      return;
    }
    setMoveData(null);
    setOpenDates(prev => ({ ...prev, [date]: true }));
  };

  // 先更新畫面再寫入資料庫，失敗就重新讀取
  const updateBooking = async (id, changes, dbChanges) => {
    setAdminBookings(prev => prev.map(b => b.id === id ? { ...b, ...changes } : b));
    const { error } = await db.from('bookings').update(dbChanges).eq('id', id);
    if (error) {
      alert(errorText(error));
      loadAdmin();
    }
  };

  const toggleConfirmStatus = (id) => {
    const targetBooking = bookings.find(b => b.id === id);
    if (!targetBooking) return;
    if (depositHidden(targetBooking)) { alert('一般教練的訂金只有主管理員可以確認。'); return; }
    if (isResidentBooking(targetBooking)) return;
    updateBooking(id, { isConfirmed: !targetBooking.isConfirmed }, { is_confirmed: !targetBooking.isConfirmed });
  };

  // type：'coach' 一般教練、'resident' 駐館教練、null 取消教練
  const setCoachType = async (key, type, { quiet = false } = {}) => {
    if (currentAdmin?.role !== 'main') { alert('只有主管理員可以設定教練。'); return false; }
    const { error } = type
      ? await db.from('customer_categories').upsert({ customer_key: key, category: type, updated_at: new Date().toISOString() })
      : await db.from('customer_categories').delete().eq('customer_key', key);
    if (error) {
      const msg = error.message || '';
      alert(/customer_categories_category_check|check constraint/.test(msg) ? '資料庫還沒有駐館教練分類，請先在 Supabase 執行 016_coach_types.sql'
        : /customer_categories/.test(msg) ? '資料庫還沒有教練分類功能，請先在 Supabase 執行 007_customer_categories.sql' : errorText(error));
      return false;
    }
    setCustomerCategories(prev => {
      const next = { ...prev };
      if (type) next[key] = type; else delete next[key];
      return next;
    });
    if (!quiet && type === 'coach') alert('已設為一般教練。\n週期訂場的每一次都要在使用日前 3 天付訂金，還沒付的會在後台上方提醒。');
    return true;
  };

  const toggleNoShow = (id) => {
    const targetBooking = bookings.find(b => b.id === id);
    if (!targetBooking) return;
    if (targetBooking.noShow && currentAdmin?.role !== 'main') { alert('爽約標記只有主管理員可以取消。'); return; }
    if (!targetBooking.noShow && currentAdmin?.role !== 'main' && !confirm(`確定要把「${targetBooking.name}」標記為爽約嗎？\n\n標記後副管理員無法取消，標錯要請主管理員取消。`)) return;
    updateBooking(id, { noShow: !targetBooking.noShow }, { no_show: !targetBooking.noShow });
  };

  const handleBulkSubmit = async () => {
    if (currentAdmin?.role !== 'main') return;
    setBulkConflicts([]);
    const single = bulkData.mode === 'single';
    if (!single && !(Number.isInteger(bulkData.weeks) && bulkData.weeks >= 1 && bulkData.weeks <= 52)) {
      alert('週數請填 1 到 52 之間的整數'); return;
    }
    if (!bulkData.name.trim() || !bulkData.startDate || bulkData.times.length === 0 || bulkData.courts.length === 0) {
      alert(`請填寫完整資訊（包含姓名、${single ? '日期' : '起始日'}、時段與場地）`); return;
    }
    if (single && bulkData.phone.trim() && !/^[0-9-]{8,15}$/.test(bulkData.phone.trim())) {
      alert('電話只能填數字與 -，或留空'); return;
    }
    const generatedDates = [];
    let currentDate = new Date(bulkData.startDate);
    for (let i = 0; i < (single ? 1 : bulkData.weeks); i++) {
      generatedDates.push(getLocalDateString(currentDate));
      currentDate.setDate(currentDate.getDate() + 7);
    }
    const conflicts = [];
    generatedDates.forEach(date => {
      bulkData.times.forEach(time => {
        bulkData.courts.forEach(court => {
          if (bookings.some(b => b.date === date && b.court.includes(court) && b.times.includes(time))) {
            conflicts.push(`${date} (${displayTime(time)}) 第${court}場地`);
          }
          if (isCourtBlockedByOpenPlay(date, time, court)) {
            conflicts.push(`${date} (${displayTime(time)}) 第${court}場地 (暢打保留)`);
          }
        });
      });
    });
    if (conflicts.length > 0) { setBulkConflicts(conflicts); return; }

    const times = [...bulkData.times].sort((a, b) => parseInt(a) - parseInt(b));
    const courts = [...bulkData.courts].sort((a, b) => parseInt(a) - parseInt(b));
    const { error } = single
      ? await db.rpc('create_admin_booking', { p_name: bulkData.name.trim(), p_phone: bulkData.phone.trim(), p_date: generatedDates[0], p_times: times, p_courts: courts })
      : await db.rpc('create_bulk_bookings', { p_name: bulkData.name.trim(), p_dates: generatedDates, p_times: times, p_courts: courts, ...(bulkData.payer === 'coach' ? { p_paid: false } : {}) });
    refreshAll();
    if (error) {
      if (!single && bulkData.payer === 'coach' && /create_bulk_bookings|PGRST202/.test(`${error.message} ${error.code}`)) {
        alert('資料庫還沒有教練訂金功能，請先在 Supabase 執行 015_bulk_pay_per_visit.sql');
      } else if (/create_admin_booking/.test(error.message)) {
        alert('資料庫還沒有單次預約功能，請先在 Supabase 執行 003_admin_single_booking.sql');
      } else if (/INVALID_DATE/.test(error.message)) {
        alert('不能選擇今天以前的日期');
      } else if (/INVALID_PHONE/.test(error.message)) {
        alert('電話只能填數字與 -，或留空');
      } else {
        alert(errorText(error));
      }
      return;
    }
    // 教練週期訂場：順便把這個週期名稱標成一般教練或駐館教練
    if (!single && bulkData.payer !== 'paid') await setCoachType(`bulk:${bulkData.name.trim()}`, bulkData.payer, { quiet: true });
    // 教練單次授課：把這位教練（有手機用手機，沒有用名字）標成教練，列表就不會顯示成臨打
    if (single && bulkData.payer !== 'paid' && currentAdmin?.role === 'main') {
      const phone = bulkData.phone.trim();
      const key = isValidPhone(phone) ? phone : `name:${bulkData.name.trim()}`;
      if (lessonTypeOf(key, bulkData.name) !== bulkData.payer) await setCoachType(key, bulkData.payer, { quiet: true });
    }
    alert(single ? `已建立 ${generatedDates[0]} 的預約！` : `成功建立 ${bulkData.weeks} 筆預約！${bulkData.payer === 'coach' ? '\n每一次都要在使用日前 3 天付訂金；付了再到預約列表打勾，沒付的會在後台上方提醒。' : ''}`);
    setShowBulkModal(false);
    setBulkData(emptyAdminBooking());
  };

  const getDaysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();
  const getFirstDayOfMonth = (year, month) => new Date(year, month, 1).getDay();
  const prevMonth = () => setCalendarDate(new Date(calendarDate.getFullYear(), calendarDate.getMonth() - 1, 1));
  const nextMonth = () => setCalendarDate(new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 1));

  const siteHeader = (active) => (
    <header className="flex flex-col sm:flex-row sm:flex-wrap sm:justify-between sm:items-center gap-3 p-4 sm:px-6 bg-blue-950/80 backdrop-blur-md sticky top-0 z-10 border-b border-blue-800">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-yellow-400 flex items-center tracking-wide">
          冠軍羽球館 <span className="text-sm font-normal text-blue-200 ml-2">（國光店）</span>
        </h1>
        {themeButton('sm:hidden')}
      </div>
      <nav className="grid grid-cols-2 sm:flex sm:items-center gap-2">
        <button onClick={() => setView('schedule')} className={`flex items-center justify-center gap-1.5 text-xs font-medium px-3 py-2 sm:py-1.5 rounded-full border transition-colors whitespace-nowrap ${active === 'schedule' ? 'bg-yellow-500 border-yellow-400 text-ink font-bold' : 'border-blue-600 bg-blue-800 text-white hover:bg-blue-700'}`}>
          <i className="fas fa-calendar-alt text-[14px]"></i> 場地狀況
        </button>
        <button onClick={startBooking} className={`flex items-center justify-center gap-1.5 text-xs font-medium px-3 py-2 sm:py-1.5 rounded-full border transition-colors whitespace-nowrap ${active === 'booking' ? 'bg-yellow-500 border-yellow-400 text-ink font-bold' : 'border-blue-600 bg-blue-800 text-white hover:bg-blue-700'}`}>
          <i className="fas fa-calendar-day text-[14px]"></i> 預約場地
        </button>
        <button onClick={() => setView('lookup')} className={`flex items-center justify-center gap-1.5 text-xs font-medium px-3 py-2 sm:py-1.5 rounded-full border transition-colors whitespace-nowrap ${active === 'lookup' ? 'bg-yellow-500 border-yellow-400 text-ink font-bold' : 'border-blue-600 bg-blue-800 text-white hover:bg-blue-700'}`}>
          <i className="fas fa-search text-[14px]"></i> 查詢預約
        </button>
        <button onClick={() => setShowTerms(true)} className="flex items-center justify-center gap-1.5 text-xs font-medium px-3 py-2 sm:py-1.5 rounded-full border transition-colors whitespace-nowrap border-blue-600 bg-blue-800 text-white hover:bg-blue-700">
          <i className="fas fa-file-contract text-[14px]"></i> 使用條款
        </button>
        {themeButton('hidden sm:flex')}
      </nav>
      {(loadError || !dataLoaded) && (
        <p role="status" className={`sm:basis-full text-xs font-bold px-3 py-2 rounded-lg ${loadError ? 'bg-red-950 text-red-300 border border-red-800' : 'bg-blue-900 text-blue-200'}`}>
          {loadError || '正在讀取最新場地資料…'}
        </p>
      )}
    </header>
  );

  // 使用條款視窗（客人頁面與後台預覽共用）
  const termsModal = (
    <>
      {(showTerms || termsPreview !== null) && (() => {
        const closeTerms = () => { setShowTerms(false); setTermsPreview(null); };
        const text = termsPreview !== null ? termsPreview : customTerms ? customTerms.text : null;
        const version = termsPreview !== null ? `${todayString}（預覽，還沒儲存）` : customTerms ? customTerms.updated || TERMS_VERSION : TERMS_VERSION;
        return (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-6 text-left" role="dialog" aria-modal="true" aria-labelledby="terms-title" onClick={closeTerms}>
          <div className="bg-blue-950 border border-blue-700 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-blue-800">
              <div>
                <h2 id="terms-title" className="text-lg font-bold text-yellow-400">冠軍羽球館（國光店）預約系統使用條款</h2>
                <p className="text-xs text-blue-400 mt-0.5">版本日期：{version}</p>
              </div>
              <button type="button" onClick={closeTerms} aria-label="關閉" className="p-2 text-blue-300 hover:text-white"><i className="fas fa-xmark text-[20px]"></i></button>
            </div>
            <div className="overflow-y-auto custom-scrollbar px-5 py-4 space-y-5 text-sm text-blue-100 leading-relaxed">
              {text !== null ? (() => {
                // 連續的小項目放在同一個清單
                const blocks = [];
                parseTermsText(text).forEach(line => {
                  const last = blocks[blocks.length - 1];
                  if (line.kind === 'li' && last && last.kind === 'ul') last.items.push(line.text);
                  else blocks.push(line.kind === 'li' ? { kind: 'ul', items: [line.text] } : line);
                });
                return blocks.map((b, i) => b.kind === 'h' ? <h3 key={i} className="font-bold text-white text-base pt-2">{b.text}</h3>
                  : b.kind === 'ul' ? <ul key={i} className="list-disc pl-6 space-y-0.5">{b.items.map((li, j) => <li key={j}>{li}</li>)}</ul>
                  : <p key={i}>{b.text}</p>);
              })() : <>
              <p>{TERMS_INTRO}</p>
              {termsSections(shop.contactPhone).map(sec => (
                <section key={sec.title} className="space-y-1.5">
                  <h3 className="font-bold text-white text-base">{sec.title}</h3>
                  {sec.items.map(item => typeof item === 'string' ? <p key={item}>{item}</p> : (
                    <div key={item.text}>
                      <p>{item.text}</p>
                      <ul className="list-disc pl-6 space-y-0.5">{item.list.map(li => <li key={li}>{li}</li>)}</ul>
                    </div>
                  ))}
                </section>
              ))}
              </>}
              <p className="text-right text-blue-300">冠軍羽球館（國光店）</p>
            </div>
            <div className="px-5 py-3 border-t border-blue-800 flex justify-end">
              <button type="button" onClick={closeTerms} className="px-6 py-2 rounded-xl bg-yellow-500 text-ink font-bold hover:bg-yellow-400">{termsPreview !== null ? '關閉預覽' : '我知道了'}</button>
            </div>
          </div>
        </div>
        );
      })()}
    </>
  );

  const siteFooter = (
    <footer className="max-w-2xl mx-auto px-4 pb-10 text-center text-sm text-blue-300 space-y-1">
      <p>
        預約問題、改期或取消請來電：
        <a href={`tel:${shop.contactPhone.replace(/[^0-9+]/g, '')}`} className="text-yellow-400 font-bold underline underline-offset-2 whitespace-nowrap">{shop.contactPhone}</a>
      </p>
      <p className="text-xs text-blue-400"><button type="button" onClick={() => setShowTerms(true)} className="underline underline-offset-2 hover:text-yellow-400">預約系統使用條款</button></p>
      <p className="text-xs text-blue-400">冠軍羽球館（國光店）· <a href={MAP_URL} target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-yellow-400">{SHOP_ADDRESS}</a></p>
      {termsModal}
    </footer>
  );

  const bookingCard = (b) => (
    <div key={b.id} className="bg-blue-950 border border-blue-700 rounded-2xl p-5 shadow-lg relative overflow-hidden">
      <div className={`absolute top-0 right-0 px-3 py-1 text-xs font-bold rounded-bl-xl ${b.isConfirmed ? 'bg-green-500 text-white' : 'bg-yellow-500 text-ink'}`}>
        {b.isConfirmed ? '已確認成功' : '等待店家確認'}
      </div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mt-2">
        <div>
          <h4 className="text-white font-bold text-lg mb-1">{b.date} <span className="text-blue-400 text-sm font-normal ml-2">第 {Array.isArray(b.court) ? b.court.join(', ') : b.court} 場地</span></h4>
          <div className="flex flex-wrap gap-2 mt-2">
            {b.times.map(t => <span key={t} className="bg-blue-900 border border-blue-600 text-blue-200 px-2 py-1 rounded text-xs">{displayTime(t)}</span>)}
          </div>
        </div>
        <div className="text-left sm:text-right">
          <p className="text-blue-400 text-xs mb-1">訂單建立時間</p>
          <p className="text-blue-200 text-sm">{new Date(b.createdAt).toLocaleString('zh-TW', { hour12: false })}</p>
        </div>
      </div>
    </div>
  );

  if (view === 'done' && lastBooking) {
    return (
      <div className="min-h-screen">
        {siteHeader('done')}

        <main className="max-w-lg mx-auto p-4 sm:p-6 pb-24">
          <div className="text-center mt-6 mb-6">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-green-500 flex items-center justify-center shadow-lg">
              <i className="fas fa-check text-white text-[32px]"></i>
            </div>
            <h2 className="text-2xl font-extrabold text-white mb-2">預約已送出</h2>
            <p className="text-blue-300 text-sm">店家核對匯款後會確認您的預約，可隨時到「查詢預約」查看狀態。</p>
          </div>

          <div className="space-y-4">
            {bookingCard(lastBooking)}
            <div className="bg-blue-900/40 p-4 rounded-xl border border-blue-700/50 text-sm text-blue-200 grid grid-cols-2 gap-y-2">
              <div className="text-blue-300">預約人：</div><div className="text-white font-medium text-right">{lastBooking.name}</div>
              <div className="text-blue-300">聯絡電話：</div><div className="text-white font-mono text-right">{lastBooking.userPhone}</div>
              <div className="text-blue-300">匯款後五碼：</div><div className="text-yellow-400 font-mono font-bold text-right tracking-widest">{lastBooking.transferCode}</div>
              <div className="text-blue-300">訂金：</div><div className="text-red-400 font-bold text-right">NT$ {lastBooking.court.length * lastBooking.times.length * 100}</div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 mt-8">
            <button onClick={startBooking} className="flex-1 flex items-center justify-center px-6 py-3 bg-yellow-500 text-ink font-bold rounded-xl hover:bg-yellow-400 transition-all shadow-lg">
              <i className="fas fa-calendar-day mr-2 text-[18px]"></i> 再預約一筆
            </button>
            <button onClick={() => setView('lookup')} className="flex-1 flex items-center justify-center px-6 py-3 rounded-xl border border-blue-600 text-blue-100 font-bold hover:bg-blue-800 transition-colors">
              <i className="fas fa-search mr-2 text-[16px]"></i> 查詢我的預約
            </button>
          </div>
        </main>
        {siteFooter}
      </div>
    );
  }

  if (view === 'schedule') {
    // 與臨打預約相同範圍：今天起到 BOOKING_DAYS 天後
    const days = [];
    for (let i = 0; i <= BOOKING_DAYS; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() + i);
      days.push(getLocalDateString(d));
    }
    const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
    const weekdayOf = (dateStr) => weekdayNames[new Date(dateStr).getDay()];
    const shownDate = days.includes(scheduleDate) ? scheduleDate : days[0];

    // 只顯示空位 / 已預約 / 暢打，不透露預約人資料
    const slotState = (dateStr, slot, courtStr) => {
      if (slot.isPast) return 'past';
      if (isCourtBlockedByOpenPlay(dateStr, slot.value, courtStr)) return 'openplay';
      const taken = bookings.some(b => {
        const courtArray = Array.isArray(b.court) ? b.court : [b.court];
        return b.date === dateStr && b.times.includes(slot.value) && courtArray.includes(courtStr);
      });
      return taken ? 'booked' : 'free';
    };
    const freeCount = (dateStr) => getAvailableTimes(dateStr).reduce((n, slot) => n + ['1', '2', '3', '4'].filter(c => slotState(dateStr, slot, c) === 'free').length, 0);
    const bookSlot = (dateStr, time, courtStr) => {
      setBookingData({ ...emptyBooking(), date: dateStr, times: [time], court: [courtStr] });
      setStep(3);
      setView('booking');
    };
    const slots = getAvailableTimes(shownDate);

    return (
      <div className="min-h-screen">
        {siteHeader('schedule')}

        <main className="max-w-3xl mx-auto p-4 sm:p-6 pb-24">
          <div className="text-center mb-6 mt-4">
            <h2 className="text-3xl font-extrabold text-white mb-2 tracking-wide">兩週場地狀況</h2>
            <p className="text-blue-300 text-sm">今天起 {BOOKING_DAYS} 天內的空位，點「空位」即可直接預約。</p>
          </div>

          <div className="flex gap-2 overflow-x-auto custom-scrollbar pb-2 mb-4" role="tablist" aria-label="選擇日期">
            {days.map(d => {
              const selected = d === shownDate;
              const free = freeCount(d);
              const day = new Date(d).getDay();
              const weekend = day === 0 || day === 6;
              return (
                <button key={d} role="tab" aria-selected={selected} onClick={() => setScheduleDate(d)} className={`flex-shrink-0 w-[4.5rem] flex flex-col items-center py-2 rounded-xl border-2 transition-all ${selected ? 'bg-yellow-500 border-yellow-400 text-ink shadow-md' : 'bg-blue-900/60 border-blue-700 text-white hover:border-yellow-400'}`}>
                  <span className={`text-xs font-bold ${selected ? '' : weekend ? 'text-yellow-400' : 'text-blue-300'}`}>{d === todayString ? '今天' : `週${weekdayOf(d)}`}</span>
                  <span className="text-lg font-extrabold leading-tight">{parseInt(d.slice(5, 7), 10)}/{parseInt(d.slice(8), 10)}</span>
                  <span className={`text-[10px] font-bold ${selected ? 'text-blue-900' : free > 0 ? 'text-green-400' : 'text-red-400'}`}>{free > 0 ? `空位 ${free}` : '已滿'}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium mb-3">
            <span className="flex items-center text-green-300"><span className="w-3 h-3 bg-green-900/50 border border-green-500 rounded mr-1"></span> 空位（可預約）</span>
            <span className="flex items-center text-red-300"><span className="w-3 h-3 bg-red-950/60 border border-red-800 rounded mr-1"></span> 已預約</span>
            <span className="flex items-center text-purple-300"><span className="w-3 h-3 bg-purple-900 border border-purple-500 rounded mr-1"></span> 暢打時段</span>
            <span className="flex items-center text-blue-400"><span className="w-3 h-3 bg-blue-950 border border-blue-800 rounded mr-1"></span> 已過時段</span>
          </div>

          <div className="bg-blue-950 rounded-2xl border border-blue-800 shadow-2xl overflow-hidden">
            <div className="p-3 border-b border-blue-800 bg-blue-900/40 text-sm font-bold text-yellow-400">
              {shownDate}（{weekdayOf(shownDate)}）
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-center border-collapse">
                <thead className="bg-blue-900">
                  <tr>
                    <th className="p-2 text-blue-300 text-xs font-bold border-b border-blue-700 w-[4.5rem]">時間</th>
                    {[1, 2, 3, 4].map(c => <th key={c} className="p-2 text-yellow-500 text-xs font-bold border-b border-blue-700">第 {c} 場</th>)}
                  </tr>
                </thead>
                <tbody>
                  {slots.map(slot => (
                    <tr key={slot.value} className="border-b border-blue-800/50">
                      <td className="p-1.5 text-blue-200 text-xs font-medium whitespace-nowrap tabular-nums">{slot.value}<span className="hidden sm:inline">–{(parseInt(slot.value, 10) + 1).toString().padStart(2, '0')}:00</span></td>
                      {['1', '2', '3', '4'].map(c => {
                        const state = slotState(shownDate, slot, c);
                        const label = { free: '空位', booked: '已預約', openplay: '暢打', past: '—' }[state];
                        const cls = {
                          free: 'bg-green-900/40 border-green-500/60 text-green-300 hover:bg-green-800/60 hover:border-green-400 cursor-pointer',
                          booked: 'bg-red-950/60 border-red-800/70 text-red-300 cursor-not-allowed',
                          openplay: 'bg-purple-900/40 border-purple-500/50 text-purple-300 cursor-not-allowed',
                          past: 'bg-blue-950 border-blue-900 text-blue-700 cursor-not-allowed',
                        }[state];
                        return (
                          <td key={c} className="p-1">
                            <button type="button" disabled={state !== 'free'} onClick={() => bookSlot(shownDate, slot.value, c)} aria-label={`${shownDate} ${displayTime(slot.value)} 第 ${c} 場地：${label}`} className={`w-full h-10 rounded-lg border text-xs font-bold transition-colors ${cls}`}>
                              {label}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="text-xs text-blue-400 mt-3">平日 9:00～22:00、週末 7:00～22:00 開放；「暢打」為保留給現場暢打的場地，無法線上預約。</p>
        </main>
        {siteFooter}
      </div>
    );
  }

  if (view === 'lookup') {
    const myBookings = lookupResults || [];
    const editLookup = (setter) => (value) => { setter(value); setLookupResults(null); };

    return (
      <div className="min-h-screen">
        {siteHeader('lookup')}

        <main className="max-w-2xl mx-auto p-4 sm:p-6 pb-24">
          <div className="text-center mb-6 mt-4">
            <h2 className="text-3xl font-extrabold text-white mb-2 tracking-wide">查詢我的預約</h2>
            <p className="text-blue-300 text-sm">輸入預約時留下的姓名、手機號碼與匯款後五碼。</p>
          </div>

          <form onSubmit={runLookup} className="bg-blue-950/60 border border-blue-800 rounded-2xl p-4 mb-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="lookup-name" className="block text-sm font-medium text-blue-200 mb-1.5 flex items-center"><i className="fas fa-user mr-1 text-[16px]"></i> 姓名</label>
              <input id="lookup-name" type="text" autoComplete="name" placeholder="預約時填的姓名" value={lookupName} onChange={e => editLookup(setLookupName)(e.target.value)} className="w-full bg-blue-900 border border-blue-700 rounded-xl p-3.5 text-white text-lg focus:outline-none focus:border-yellow-400 transition-all placeholder-blue-500 placeholder:text-base" />
            </div>
            <div>
            <label htmlFor="lookup-phone" className="block text-sm font-medium text-blue-200 mb-1.5 flex items-center"><i className="fas fa-phone mr-1 text-[16px]"></i> 手機號碼</label>
            <input id="lookup-phone" type="tel" inputMode="numeric" placeholder="09xxxxxxxx" value={lookupPhone} onChange={e => editLookup(setLookupPhone)(e.target.value.replace(/\D/g, '').slice(0, 10))} className="w-full bg-blue-900 border border-blue-700 rounded-xl p-3.5 text-white font-mono text-lg focus:outline-none focus:border-yellow-400 transition-all placeholder-blue-500" />
            </div>
            <div>
              <label htmlFor="lookup-code" className="block text-sm font-medium text-blue-200 mb-1.5 flex items-center"><i className="fas fa-money-bill-wave mr-1 text-[16px]"></i> 匯款後五碼</label>
              <input id="lookup-code" type="text" inputMode="numeric" placeholder="5 位數字" value={lookupCode} onChange={e => editLookup(setLookupCode)(e.target.value.replace(/\D/g, '').slice(0, 5))} className="w-full bg-blue-900 border border-blue-700 rounded-xl p-3.5 text-white font-mono text-lg tracking-widest focus:outline-none focus:border-yellow-400 transition-all placeholder-blue-500 placeholder:tracking-normal" />
            </div>
            <button type="submit" disabled={!lookupReady || lookupBusy} className="sm:col-span-3 py-3 bg-yellow-500 text-ink font-bold rounded-xl hover:bg-yellow-400 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center">
              <i className="fas fa-search mr-2 text-[16px]"></i> {lookupBusy ? '查詢中…' : '查詢'}
            </button>
          </form>

          {lookupResults && (
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-xl font-bold text-yellow-400 flex items-center"><i className="fas fa-history mr-2"></i> 預約紀錄</h3>
              <span className="bg-blue-800 text-blue-200 text-xs px-2 py-1 rounded-full font-bold">共 {myBookings.length} 筆</span>
            </div>
          )}

          <div className="space-y-4">
            {!lookupReady ? (
              <p className="text-blue-400 text-sm text-center">請填寫姓名、10 碼手機號碼與 5 碼匯款後五碼</p>
            ) : !lookupResults ? (
              <p className="text-blue-400 text-sm text-center">{lookupBusy ? '查詢中…' : '按「查詢」查看預約紀錄'}</p>
            ) : myBookings.length === 0 ? (
              <div className="bg-blue-950/60 border border-blue-800 rounded-2xl p-8 text-center backdrop-blur-sm">
                <i className="fas fa-calendar-day mx-auto text-blue-700 mb-4 text-[48px] block text-center"></i>
                <p className="text-blue-300 font-medium">找不到符合的預約，請確認姓名、手機號碼與匯款後五碼都和預約時相同。</p>
              </div>
            ) : myBookings.map(bookingCard)}
          </div>
        </main>
        {siteFooter}
      </div>
    );
  }

  const inputCls = 'w-full bg-blue-900 border border-blue-700 rounded-xl p-3.5 text-white focus:outline-none focus:border-yellow-400 transition-all placeholder-blue-500';

  if (view === 'reset-password') {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="bg-blue-950 p-8 rounded-2xl border border-blue-800 w-full max-w-sm shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-2 bg-yellow-500"></div>
          <h2 className="text-2xl font-bold text-center text-yellow-400 mb-2 flex justify-center items-center">
            <i className="fas fa-key mr-2 text-[22px]"></i> 設定新密碼
          </h2>
          <p className="text-blue-300 text-sm text-center mb-6">請設定新的後台密碼（至少 8 碼）。</p>
          <form onSubmit={handlePasswordUpdate} className="space-y-4">
            <input id="reset-new-password" type="password" autoComplete="new-password" placeholder="新密碼" value={newPassword} onChange={e => { setNewPassword(e.target.value); setPwdNotice(''); }} className={inputCls} />
            <input id="reset-new-password-2" type="password" autoComplete="new-password" placeholder="再輸入一次新密碼" value={newPassword2} onChange={e => { setNewPassword2(e.target.value); setPwdNotice(''); }} className={inputCls} />
            {pwdNotice && <p className="text-yellow-300 text-sm text-center font-medium">{pwdNotice}</p>}
            <button type="submit" disabled={authBusy} className="w-full py-4 bg-yellow-500 text-ink font-bold rounded-xl hover:bg-yellow-400 transition-colors disabled:opacity-50">{authBusy ? '儲存中…' : '儲存新密碼並進入後台'}</button>
          </form>
        </div>
      </div>
    );
  }

  if (view === 'admin-login') {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="bg-blue-950 p-8 rounded-2xl border border-blue-800 w-full max-w-sm shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-2 bg-red-500"></div>
          <div className="flex justify-end -mt-3 mb-2">{themeButton()}</div>
          <h2 className="text-2xl font-bold text-center text-red-400 mb-6 flex justify-center items-center">
            <i className="fas fa-user-shield mr-2 text-[24px]"></i> {resetMode ? '忘記密碼' : '管理員登入'}
          </h2>
          {resetMode ? (
            <form onSubmit={handleResetRequest} className="space-y-4">
              <p className="text-blue-200 text-sm">主管理員請輸入 Email，我們會寄一封重設密碼信給你。</p>
              <p className="text-yellow-300/90 text-xs">副管理員忘記密碼請找主管理員，在後台「設定 → 副管理員 → 改密碼」重新設定。</p>
              <input id="reset-email" type="email" autoComplete="email" required placeholder="管理員 Email" value={adminEmail} onChange={e => { setAdminEmail(e.target.value); setAuthNotice(''); }} className={inputCls} />
              {authNotice && <p className="text-yellow-300 text-sm font-medium leading-relaxed">{authNotice}</p>}
              <button type="submit" disabled={authBusy} className="w-full py-4 bg-red-500 text-white font-bold rounded-xl hover:bg-red-400 transition-colors disabled:opacity-50">{authBusy ? '寄送中…' : '寄送重設密碼信'}</button>
              <button type="button" onClick={() => { setResetMode(false); setAuthNotice(''); }} className="w-full text-blue-300 text-sm hover:text-white transition-colors">返回登入</button>
            </form>
          ) : (
            <form onSubmit={handleAdminLogin} autoComplete="off" className="space-y-4">
              {rememberedEmail ? (
                <div className="flex items-center justify-between gap-3 bg-blue-900/60 border border-blue-700 rounded-xl px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-xs text-blue-400">登入帳號</p>
                    <p className="text-white text-sm font-medium break-all">{rememberedEmail}</p>
                  </div>
                  <button type="button" onClick={switchAdminAccount} className="text-xs text-blue-300 hover:text-white underline underline-offset-2 whitespace-nowrap">換帳號</button>
                </div>
              ) : (
                <input id="admin-email" type="email" autoComplete="off" required placeholder="管理員 Email" value={adminEmail} onChange={e => { setAdminEmail(e.target.value); setLoginError(''); }} className={inputCls} />
              )}
              <input id="admin-password" type="password" autoComplete="off" required autoFocus={!!rememberedEmail} placeholder="密碼" value={adminPassword} onChange={e => { setAdminPassword(e.target.value); setLoginError(''); }} className={inputCls} />
              <label className="flex items-start gap-2.5 bg-blue-900/40 border border-blue-800 rounded-xl px-3 py-2.5 cursor-pointer">
                <input type="checkbox" checked={keepLoggedIn} onChange={e => setKeepLoggedIn(e.target.checked)} className="mt-0.5 w-5 h-5 accent-yellow-500 shrink-0" />
                <span className="text-sm text-blue-100 leading-snug">這是我自己的電腦或手機，<b>保持登入</b>
                  <span className="block text-xs text-blue-400 mt-0.5">只對主管理員有效：勾了之後，這台裝置關掉也不用重新登入。櫃台等共用電腦請不要勾。</span>
                </span>
              </label>
              {loginError && <p className="text-red-400 text-sm text-center font-medium">{loginError}</p>}
              {authNotice && <p className="text-yellow-300 text-sm text-center font-medium">{authNotice}</p>}
              <button type="submit" disabled={authBusy} className="w-full py-4 bg-red-500 text-white font-bold rounded-xl hover:bg-red-400 transition-colors shadow-lg shadow-red-500/20 disabled:opacity-50">{authBusy ? '登入中…' : '登入後台'}</button>
              <div className="flex justify-between items-center px-1">
                <button type="button" onClick={() => { setResetMode(true); setAuthNotice(''); setLoginError(''); }} className="text-blue-400 text-sm hover:text-white transition-colors">忘記密碼？</button>
                <a href="./" className="text-blue-300 text-sm hover:text-white transition-colors">前往預約網頁</a>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  if (view === 'admin-panel') {
    // 預約列表只放今天與以後；過了當天的預約到「客人名單」查看（資料保留，不刪除）
    const startKey = (b) => `${b.date} ${[...b.times].sort()[0]}`;
    const upcomingBookings = bookings.filter(b => b.date >= todayString);
    let sortedBookings = [...upcomingBookings].sort((a, b) => startKey(a).localeCompare(startKey(b)));
    // 待確認：客人的訂金還沒確認；週期未付款只有到了當天才算（以後的場次還不用付）
    const needsAttention = (b) => {
      if (b.isConfirmed) return false;
      if (isResidentBooking(b)) return false;
      if (!b.isBulk) return true;
      if (coachTypeOf(b) === 'resident') return false;
      if (depositHidden(b)) return false;
      if (coachTypeOf(b) === 'coach') return depositState(b) !== 'waiting';
      return b.date <= todayString;
    };

    if (listFilter === 'pending') {
      sortedBookings = sortedBookings.filter(needsAttention);
    } else if (listFilter === 'regular') {
      sortedBookings = sortedBookings.filter(b => !b.isBulk && !bookingLessonType(b));
    } else if (listFilter === 'bulk') {
      sortedBookings = sortedBookings.filter(b => b.isBulk && !bookingLessonType(b));
    } else if (listFilter === 'coach') {
      sortedBookings = sortedBookings.filter(b => bookingLessonType(b));
    }

    const pendingCount = upcomingBookings.filter(needsAttention).length;
    // 一般教練週期訂場：今天到期或已經逾期還沒付訂金的場次
    const coachDepositAlerts = upcomingBookings.filter(b => !depositHidden(b) && needsCoachDeposit(b) && depositState(b) !== 'waiting')
      .sort((a, b) => startKey(a).localeCompare(startKey(b)));

    // 依日期分段（已經依日期、時段排好）
    const bookingGroups = [];
    sortedBookings.forEach(b => {
      const last = bookingGroups[bookingGroups.length - 1];
      if (last && last.date === b.date) last.items.push(b);
      else bookingGroups.push({ date: b.date, items: [b] });
    });
    const tomorrowString = (() => { const d = new Date(today); d.setDate(d.getDate() + 1); return getLocalDateString(d); })();
    const dateHeading = (dateStr) => {
      const [, m, d] = dateStr.split('-').map(Number);
      const weekday = ['日', '一', '二', '三', '四', '五', '六'][new Date(dateStr).getDay()];
      const tag = dateStr === todayString ? '今天' : dateStr === tomorrowString ? '明天' : '';
      return { label: `${m}/${d}（${weekday}）`, tag };
    };
    const listColumns = currentAdmin?.role === 'main' ? 8 : 7;

    // 客人名單：有手機號碼的依電話整理；週期預約與後台建立、沒有手機號碼的預約依名稱整理
    const customerMap = {};
    bookings.forEach(b => {
      const phone = b.userPhone || '';
      const key = b.isBulk ? `bulk:${b.name.trim()}` : isValidPhone(phone) ? phone : `name:${b.name.trim()}`;
      if (!customerMap[key]) {
        customerMap[key] = { key, kind: b.isBulk ? 'bulk' : isValidPhone(phone) ? 'phone' : 'internal', phone: isValidPhone(phone) ? phone : '', bookings: [] };
      }
      customerMap[key].bookings.push(b);
    });
    const customers = Object.values(customerMap).map(c => {
      const byDate = [...c.bookings].sort((a, b) => b.date.localeCompare(a.date) || new Date(b.createdAt) - new Date(a.createdAt));
      // 沒有手機號碼的單次預約可能填了市話，顯示最近一筆的電話
      const otherPhone = c.kind === 'internal' ? (byDate.find(b => b.userPhone && b.userPhone !== '內部建立') || {}).userPhone || '' : '';
      return { ...c, otherPhone, bookings: byDate, name: byDate[0].name, lastDate: byDate[0].date, noShows: c.bookings.filter(b => b.noShow).length };
    });
    const noShowsByPhone = Object.fromEntries(customers.filter(c => c.kind === 'phone').map(c => [c.phone, c.noShows]));
    // 分頁：被標記為教練的放「教練」，其餘週期預約放「週期」，其他放「臨打」
    const tabOf = (c) => lessonTypeOf(c.key, c.name) ? 'coach' : c.kind === 'bulk' ? 'bulk' : 'walkin';
    // 客人名單的「預約時段」：週期（含教練週期）列出固定的「每週幾 幾點～幾點」，單次列出下一次（沒有就上一次）
    // 連續的時段合併成一段，例如 19:00、20:00 → 19:00～21:00；不連續的用「、」分開
    const timeRange = (times) => {
      const hs = [...new Set(times.map(t => parseInt(t, 10)))].sort((a, b) => a - b);
      const parts = [];
      hs.forEach(h => { const last = parts[parts.length - 1]; if (last && last[1] === h) last[1] = h + 1; else parts.push([h, h + 1]); });
      return parts.map(([a, z]) => `${pad2(a)}:00～${pad2(z)}:00`).join('、');
    };
    const weekdayOf = (dateStr) => { const [y, m, d] = dateStr.split('-').map(Number); return WEEKDAYS[new Date(y, m - 1, d).getDay()]; };
    const slotSummary = (c) => {
      const upcoming = c.bookings.filter(b => b.date >= todayString).sort((a, b) => a.date.localeCompare(b.date));
      if (c.kind === 'bulk') {
        const pool = upcoming.length ? upcoming : c.bookings;
        const seen = new Map();
        pool.forEach(b => {
          const text = `每週${weekdayOf(b.date)} ${timeRange(b.times)}・第 ${b.court.join(', ')} 場`;
          seen.set(text, (seen.get(text) || 0) + 1);
        });
        const lines = [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([text]) => text);
        return { lines: lines.slice(0, 3), more: lines.length - 3, next: upcoming[0] };
      }
      const b = upcoming[0] || c.bookings[0];
      return { lines: [`${upcoming[0] ? '下次' : '上次'} ${shortDate(b.date)}（${weekdayOf(b.date)}）${timeRange(b.times)}・第 ${b.court.join(', ')} 場`], more: 0 };
    };
    const tabCounts = customers.reduce((n, c) => ({ ...n, [tabOf(c)]: (n[tabOf(c)] || 0) + 1 }), {});
    const term = customerSearch.trim().toLowerCase();
    const filteredCustomers = customers
      .filter(c => tabOf(c) === customerTab)
      .filter(c => !term || c.name.toLowerCase().includes(term) || (c.phone || c.otherPhone).includes(term))
      // 有手機號碼的客人在前，再來是後台建立、週期預約
      .sort((a, b) => ['phone', 'internal', 'bulk'].indexOf(a.kind) - ['phone', 'internal', 'bulk'].indexOf(b.kind)
        || b.bookings.length - a.bookings.length || b.lastDate.localeCompare(a.lastDate));

    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const daysInMonth = getDaysInMonth(year, month);
    const firstDay = getFirstDayOfMonth(year, month);
    const calendarDays = [];
    for (let i = 0; i < firstDay; i++) calendarDays.push(null);
    for (let i = 1; i <= daysInMonth; i++) {
      const dStr = getLocalDateString(new Date(year, month, i));
      const count = bookings.filter(b => b.date === dStr).length;
      calendarDays.push({ day: i, dateStr: dStr, count });
    }

    return (
      <div className="min-h-screen bg-blue-900 p-4 sm:p-6 font-sans">
        {termsModal}
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-6 gap-4 bg-blue-950 p-4 rounded-xl border border-blue-800 shadow-lg">
            <div className="shrink-0">
              <h2 className="text-2xl font-bold text-yellow-400 flex items-center whitespace-nowrap">
                <i className="fas fa-user-shield mr-2 text-[22px]"></i> 預約管理系統
                <span className="text-sm font-normal text-blue-300 ml-3 bg-blue-900 px-2 py-1 rounded border border-blue-700">
                  身分：{currentAdmin?.role === 'main' ? '主管理員' : '副管理員'}
                </span>
              </h2>
            </div>

            <div className="flex flex-wrap gap-3 w-full lg:w-auto">
              <div className="flex bg-blue-900 rounded-lg p-1 border border-blue-700 w-full sm:w-auto overflow-x-auto">
                <button onClick={() => setAdminTab('list')} className={`flex-1 sm:flex-none flex items-center justify-center px-4 py-2 rounded-md text-sm font-bold transition-all whitespace-nowrap ${adminTab === 'list' ? 'bg-yellow-500 text-ink shadow' : 'text-blue-300 hover:text-white'}`}>
                  <i className="fas fa-list text-[16px] mr-2"></i> 預約列表
                </button>
                <button onClick={() => setAdminTab('calendar')} className={`flex-1 sm:flex-none flex items-center justify-center px-4 py-2 rounded-md text-sm font-bold transition-all whitespace-nowrap ${adminTab === 'calendar' ? 'bg-yellow-500 text-ink shadow' : 'text-blue-300 hover:text-white'}`}>
                  <i className="fas fa-calendar-day text-[16px] mr-2"></i> 檔期表
                </button>
                {currentAdmin?.role === 'main' && (
                <button onClick={() => setAdminTab('customers')} className={`flex-1 sm:flex-none flex items-center justify-center px-4 py-2 rounded-md text-sm font-bold transition-all whitespace-nowrap ${adminTab === 'customers' ? 'bg-yellow-500 text-ink shadow' : 'text-blue-300 hover:text-white'}`}>
                  <i className="fas fa-users text-[16px] mr-2"></i> 客人名單
                </button>
                )}
                {currentAdmin?.role === 'main' && (
                  <button onClick={() => setAdminTab('finance')} className={`flex-1 sm:flex-none flex items-center justify-center px-4 py-2 rounded-md text-sm font-bold transition-all whitespace-nowrap ${adminTab === 'finance' ? 'bg-yellow-500 text-ink shadow' : 'text-blue-300 hover:text-white'}`}>
                    <i className="fas fa-chart-bar text-[16px] mr-2"></i> 財務報表
                  </button>
                )}
                {currentAdmin?.role === 'sub' && (
                  <button onClick={() => setAdminTab('sales')} className={`flex-1 sm:flex-none flex items-center justify-center px-4 py-2 rounded-md text-sm font-bold transition-all whitespace-nowrap ${adminTab === 'sales' ? 'bg-yellow-500 text-ink shadow' : 'text-blue-300 hover:text-white'}`}>
                    <i className="fas fa-cash-register text-[16px] mr-2"></i> 每日登記
                  </button>
                )}
                {currentAdmin?.role === 'main' && (
                  <button onClick={() => { setAdminTab('openplay'); openOpManage(opManageDate); }} className={`flex-1 sm:flex-none flex items-center justify-center px-4 py-2 rounded-md text-sm font-bold transition-all whitespace-nowrap ${adminTab === 'openplay' ? 'bg-yellow-500 text-ink shadow' : 'text-blue-300 hover:text-white'}`}>
                    <BadmintonIcon className="text-[16px] mr-2" /> 暢打管理
                  </button>
                )}
                {/* 設定只給主管理員；副管理員的密碼由主管理員在這裡修改 */}
                {currentAdmin?.role === 'main' && (
                  <button onClick={() => { setAdminTab('settings'); setPwdNotice(''); setShopNotice(''); setShopForm(shop); setTermsNotice(''); setTermsForm(customTerms ? customTerms.text : defaultTermsText(shop.contactPhone)); loadAdmins(); }} className={`flex-1 sm:flex-none flex items-center justify-center px-4 py-2 rounded-md text-sm font-bold transition-all whitespace-nowrap ${adminTab === 'settings' ? 'bg-yellow-500 text-ink shadow' : 'text-blue-300 hover:text-white'}`}>
                    <i className="fas fa-cog text-[16px] mr-2"></i> 設定
                  </button>
                )}
              </div>

              {currentAdmin?.role === 'main' && adminTab !== 'settings' && adminTab !== 'openplay' && adminTab !== 'customers' && adminTab !== 'finance' && (
                <button onClick={() => { setBulkConflicts([]); setShowBulkModal(true); }} className="flex-1 sm:flex-none flex items-center justify-center px-4 py-2.5 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400 transition-colors shadow-lg">
                  <i className="fas fa-plus-circle text-[18px] mr-1"></i> 新增預約
                </button>
              )}
              <a href="./" target="_blank" rel="noopener" className="flex items-center justify-center px-4 py-2.5 bg-blue-800 text-blue-100 rounded-lg hover:bg-blue-700 hover:text-white transition-colors border border-blue-700">
                <i className="fas fa-home text-[16px] mr-1"></i> 預約網頁
              </a>
              <button onClick={toggleNotify} aria-pressed={notifyOn} title={notifyOn ? '新預約通知：開（按一下關閉）' : '新預約通知：關（按一下開啟）'}
                className={`flex items-center justify-center px-3.5 py-2.5 rounded-lg transition-colors border whitespace-nowrap ${notifyOn ? 'bg-green-700 border-green-500 text-white hover:bg-green-600' : 'bg-blue-800 border-blue-700 text-blue-100 hover:bg-blue-700 hover:text-white'}`}>
                <i className={`fas ${notifyOn ? 'fa-bell' : 'fa-bell-slash'} text-[16px]`}></i><span className="ml-1.5 text-sm">{notifyOn ? '通知開' : '通知關'}</span>
              </button>
              {themeButton('', 'px-3.5 py-2.5 bg-blue-800 text-blue-100 rounded-lg hover:bg-blue-700 hover:text-white border border-blue-700', true)}
              <button onClick={handleAdminLogout} className="flex items-center justify-center px-4 py-2.5 bg-blue-800 text-blue-100 rounded-lg hover:bg-blue-700 hover:text-white transition-colors border border-blue-700">
                <i className="fas fa-sign-out-alt text-[18px] mr-1"></i> 退出
              </button>
            </div>
          </div>

          {/* 後台 - 預約列表 */}
          {coachDepositAlerts.length > 0 && (
            <div className="mb-6 bg-blue-950 rounded-2xl border-2 border-red-700 shadow-2xl overflow-hidden" role="status">
              <div className="bg-red-950/60 px-4 py-3 border-b border-red-800 flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="text-red-300 font-bold flex items-center"><i className="fas fa-bell mr-2"></i>教練訂金提醒（{coachDepositAlerts.length} 筆）</h3>
                <p className="text-xs text-blue-200">一般教練的週期訂場要在使用日前 3 天付訂金；逾期沒付可以取消那一次。</p>
              </div>
              <div className="divide-y divide-blue-800/60 max-h-72 overflow-y-auto custom-scrollbar">
                {coachDepositAlerts.map(b => {
                  const overdue = depositState(b) === 'overdue';
                  return (
                    <div key={b.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className={`px-2 py-0.5 rounded text-xs font-bold border ${overdue ? 'bg-red-900 text-red-300 border-red-700' : 'bg-yellow-900/60 text-yellow-300 border-yellow-700'}`}>{overdue ? '逾期未付，可取消' : '今天要付訂金'}</span>
                        <span className="font-bold text-white">{b.name}</span>
                        <span className="text-blue-200">{shortDate(b.date)}（{'日一二三四五六'[new Date(b.date).getDay()]}）</span>
                        <span className="text-blue-200">{b.times.map(displayTime).join('、')}</span>
                        <span className="text-blue-300">第 {b.court.join(', ')} 場</span>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => toggleConfirmStatus(b.id)} className="px-3 py-1.5 rounded-lg text-xs font-bold border bg-green-700 border-green-500 text-white hover:bg-green-600 transition-colors">已付訂金</button>
                        {currentAdmin?.role === 'main' && (
                          <button onClick={() => deleteRecords([b], `確定要取消這次預約嗎？\n\n${b.name}　${b.date}　${b.times.map(displayTime).join('、')}　第 ${b.court.join(', ')} 場\n訂金${overdue ? '已逾期' : '今天到期'}還沒付。\n\n只會取消這一次，其他週不受影響；場地會釋出給其他人預約。記得通知教練。`)} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-red-700 bg-red-900 text-red-200 hover:bg-red-600 hover:text-white transition-colors">取消這次</button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {adminTab === 'list' && (
            <div className="bg-blue-950 rounded-2xl border border-blue-800 overflow-hidden shadow-2xl">
              <div className="bg-blue-900/50 p-4 border-b border-blue-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-2 overflow-x-auto custom-scrollbar">
                <button onClick={() => setListFilter('all')} className={`px-4 py-1.5 rounded-full text-sm font-bold whitespace-nowrap transition-colors ${listFilter === 'all' ? 'bg-yellow-500 text-ink' : 'bg-blue-900 border border-blue-700 text-blue-300 hover:text-white'}`}>全部預約</button>
                <button onClick={() => setListFilter('pending')} className={`px-4 py-1.5 rounded-full text-sm font-bold whitespace-nowrap transition-colors flex items-center ${listFilter === 'pending' ? 'bg-yellow-500 text-ink' : 'bg-blue-900 border border-blue-700 text-blue-300 hover:text-white'}`}>
                  待確認
                  {pendingCount > 0 && <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] ${listFilter === 'pending' ? 'bg-red-500 text-white' : 'bg-red-500 text-white'}`}>{pendingCount}</span>}
                </button>
                <button onClick={() => setListFilter('regular')} className={`px-4 py-1.5 rounded-full text-sm font-bold whitespace-nowrap transition-colors ${listFilter === 'regular' ? 'bg-yellow-500 text-ink' : 'bg-blue-900 border border-blue-700 text-blue-300 hover:text-white'}`}>臨打預約</button>
                <button onClick={() => setListFilter('bulk')} className={`px-4 py-1.5 rounded-full text-sm font-bold whitespace-nowrap transition-colors ${listFilter === 'bulk' ? 'bg-yellow-500 text-ink' : 'bg-blue-900 border border-blue-700 text-blue-300 hover:text-white'}`}>週期預約</button>
                <button onClick={() => setListFilter('coach')} className={`px-4 py-1.5 rounded-full text-sm font-bold whitespace-nowrap transition-colors ${listFilter === 'coach' ? 'bg-yellow-500 text-ink' : 'bg-blue-900 border border-blue-700 text-blue-300 hover:text-white'}`}>教練授課</button>
              </div>
                <p className="text-xs text-blue-300">在日期上<b className="text-yellow-400">點兩下</b>查看當天預約{currentAdmin?.role === 'main' && ' · 以前的紀錄請到「客人名單」查看'}</p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-blue-100 min-w-[960px]">
                  <thead className="bg-blue-900 text-yellow-500 font-semibold border-b-2 border-blue-800">
                    <tr>
                      <th className="p-4 whitespace-nowrap w-28">狀態</th>
                      <th className="p-4 whitespace-nowrap">類型</th>
                      <th className="p-4">預約時段</th>
                      <th className="p-4 whitespace-nowrap">預約場地</th>
                      <th className="p-4 whitespace-nowrap">預約人姓名</th>
                      <th className="p-4 whitespace-nowrap">聯絡電話</th>
                      <th className="p-4 text-center whitespace-nowrap w-32">匯款後五碼</th>
                      {currentAdmin?.role === 'main' && <th className="p-4 text-center whitespace-nowrap w-20">操作</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-blue-800/50">
                    {sortedBookings.length === 0 ? (
                      <tr><td colSpan={listColumns} className="p-12 text-center text-blue-400 text-lg">今天與以後沒有這類預約</td></tr>
                    ) : (
                      bookingGroups.map(group => {
                        const { label, tag } = dateHeading(group.date);
                        const groupPending = group.items.filter(needsAttention).length;
                        return (
                      <React.Fragment key={group.date}>
                        <tr
                          tabIndex={0}
                          title="點兩下查看當天預約"
                          aria-expanded={!!openDates[group.date]}
                          onClick={() => { if (isDoubleTap(`date:${group.date}`)) toggleDate(group.date); }}
                          onKeyDown={e => { if (e.key === 'Enter') toggleDate(group.date); }}
                          className="bg-blue-900/80 cursor-pointer select-none hover:bg-blue-800/80 transition-colors">
                          <td colSpan={listColumns} className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {openDates[group.date] ? <i className="fas fa-chevron-down text-blue-400 text-[12px]"></i> : <i className="fas fa-chevron-right text-blue-400 text-[12px]"></i>}
                              <span className="text-white font-bold text-base">{label}</span>
                              {tag && <span className={`px-2 py-0.5 rounded text-xs font-bold ${tag === '今天' ? 'bg-yellow-500 text-ink' : 'bg-blue-700 text-blue-100'}`}>{tag}</span>}
                              <span className="text-blue-300 text-xs">{group.items.length} 筆</span>
                              {groupPending > 0 && <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-500 text-white">待確認 {groupPending}</span>}
                              {!openDates[group.date] && <span className="text-blue-400 text-xs ml-auto">點兩下查看</span>}
                            </div>
                          </td>
                        </tr>
                        {openDates[group.date] && group.items.map(b => (
                        <tr key={b.id} className={`transition-colors ${b.isConfirmed && !depositHidden(b) ? 'bg-green-900/10 hover:bg-green-900/20' : 'hover:bg-blue-900/40'}`}>
                          <td className="p-4">
                            {isResidentBooking(b) ? (
                              <span className="flex items-center text-xs font-bold text-emerald-300" title="駐館教練不用確認"><i className="fas fa-user-tie mr-2 text-[16px]"></i>駐館教練</span>
                            ) : depositHidden(b) ? (
                              <span className="flex items-center text-xs font-bold text-blue-300" title="一般教練的訂金由主管理員確認"><i className="fas fa-user-tie mr-2 text-[16px]"></i>一般教練</span>
                            ) : (
                            <label className="flex items-center cursor-pointer group">
                              <input type="checkbox" checked={b.isConfirmed} onChange={() => toggleConfirmStatus(b.id)} className="hidden" />
                              <div className={`w-6 h-6 rounded flex items-center justify-center border-2 transition-all mr-2 ${b.isConfirmed ? 'bg-green-500 border-green-500' : 'bg-blue-900 border-blue-600 group-hover:border-yellow-400'}`}>
                                {b.isConfirmed && <i className="fas fa-check text-white text-[16px]"></i>}
                              </div>
                              <span className={`text-xs font-bold ${b.isConfirmed ? 'text-green-400' : isUnpaidBulk(b) ? unpaidLabel(b).cls : 'text-yellow-400 animate-pulse'}`}>{b.isConfirmed ? (b.isBulk ? (coachTypeOf(b) === 'coach' ? '已付訂金' : '已付款') : '已完成') : isUnpaidBulk(b) ? unpaidLabel(b).text : '待確認'}</span>
                            </label>
                            )}
                          </td>
                          <td className="p-4">
                            {(() => {
                              const lesson = bookingLessonType(b);
                              const cls = lesson === 'resident' ? 'bg-emerald-900 text-emerald-300 border border-emerald-700'
                                : lesson === 'coach' ? 'bg-yellow-900/60 text-yellow-300 border border-yellow-700'
                                : b.isBulk ? 'bg-purple-900 text-purple-300 border border-purple-700' : 'bg-blue-800 text-blue-300 border border-blue-700';
                              return <span className={`px-2 py-1 text-[10px] font-bold rounded whitespace-nowrap ${cls}`}>{lesson === 'resident' ? '駐館教練' : lesson === 'coach' ? '一般教練' : b.isBulk ? '週期' : '臨打'}</span>;
                            })()}
                          </td>
                          <td className="p-4">
                            <div className="flex flex-wrap gap-2">
                              {b.times.map(t => <span key={t} className="bg-blue-800 border border-blue-700 text-yellow-300 px-2 py-1 rounded shadow-sm text-xs whitespace-nowrap">{displayTime(t)}</span>)}
                            </div>
                          </td>
                          <td className="p-4 text-blue-200">第 <span className="text-white font-bold">{Array.isArray(b.court) ? b.court.join(', ') : b.court}</span> 場地</td>
                          <td className="p-4 font-medium">
                            {b.name}
                            {b.date === todayString && (b.noShow
                              ? <button onClick={() => toggleNoShow(b.id)} disabled={currentAdmin?.role !== 'main'} title={currentAdmin?.role === 'main' ? '點此取消爽約' : '只有主管理員可以取消'} className={`ml-2 px-2 py-0.5 rounded text-[11px] font-bold bg-red-500 text-white border border-red-400 whitespace-nowrap ${currentAdmin?.role === 'main' ? 'hover:bg-red-400' : 'cursor-default'}`}>已標記爽約{currentAdmin?.role === 'main' && '（點此取消）'}</button>
                              : <button onClick={() => toggleNoShow(b.id)} className="ml-2 px-2 py-0.5 rounded text-[11px] font-bold bg-blue-900 border border-blue-600 text-blue-200 hover:border-red-400 hover:text-red-300 whitespace-nowrap">標記爽約</button>)}
                            {noShowsByPhone[b.userPhone] > 0 && <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-900 text-red-300 border border-red-700 whitespace-nowrap" title="此電話的爽約紀錄">爽約 {noShowsByPhone[b.userPhone]} 次</span>}
                          </td>
                          <td className="p-4 font-mono text-blue-300">{b.userPhone || '無'}</td>
                          <td className="p-4 text-center">
                            {b.transferCode ? (
                              <span className="font-mono font-bold text-yellow-400 bg-blue-900 border border-blue-700 px-3 py-1 rounded tracking-widest">{b.transferCode}</span>
                            ) : <span className="text-blue-600 text-xs bg-blue-900/50 px-2 py-1 rounded">無 (後台建立)</span>}
                          </td>
                          {currentAdmin?.role === 'main' && (
                            <td className="p-4 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button onClick={() => openMove(b)} className="px-2 py-1 text-[11px] font-bold text-blue-100 border border-blue-600 bg-blue-900 hover:border-yellow-400 hover:text-yellow-300 rounded-lg whitespace-nowrap inline-flex items-center" title="改日期、時段或場地"><i className="fas fa-arrows-alt mr-1"></i>移動</button>
                                <button onClick={() => deleteBooking(b.id)} className="p-2 text-red-400 hover:bg-red-500 hover:text-white rounded-lg transition-all inline-flex items-center shadow-sm" title={b.isBulk ? '只刪除這一筆' : '刪除'}><i className="fas fa-trash-alt text-[18px]"></i></button>
                                {b.isBulk && <button onClick={() => cancelSeries(b.name)} className="px-2 py-1 text-[11px] font-bold text-red-300 border border-red-800 bg-red-950/60 hover:bg-red-600 hover:text-white rounded-lg whitespace-nowrap" title="取消這個週期預約還沒打的全部場次">整批取消</button>}
                              </div>
                            </td>
                          )}
                        </tr>
                        ))}
                      </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 後台 - 財務報表（僅主管理員；只讀取資料） */}
          {adminTab === 'sales' && currentAdmin?.role === 'sub' && <DailySales />}

          {adminTab === 'finance' && currentAdmin?.role === 'main' && (
            <FinanceReport bookings={bookings} customerCategories={customerCategories} getOpenPlayCourts={getOpenPlayCourts} getOpenPlayTimes={getOpenPlayTimes} todayString={todayString} />
          )}

          {/* 後台 - 客人名單 */}
          {adminTab === 'customers' && currentAdmin?.role === 'main' && (
            <div className="bg-blue-950 rounded-2xl border border-blue-800 overflow-hidden shadow-2xl">
              <div className="px-4 pt-4 bg-blue-900/50 flex gap-2 overflow-x-auto custom-scrollbar" role="tablist" aria-label="客人分類">
                {[['walkin', '臨打'], ['bulk', '週期'], ['coach', '教練']].map(([tab, label]) => (
                  <button key={tab} role="tab" aria-selected={customerTab === tab} onClick={() => { setCustomerTab(tab); setExpandedPhone(null); }} className={`px-5 py-2 rounded-t-lg text-sm font-bold whitespace-nowrap transition-colors ${customerTab === tab ? 'bg-yellow-500 text-ink' : 'bg-blue-900 text-blue-300 hover:text-white'}`}>
                    {label} <span className={`ml-1 text-xs ${customerTab === tab ? 'text-blue-900' : 'text-blue-400'}`}>{tabCounts[tab] || 0}</span>
                  </button>
                ))}
              </div>
              <div className="p-4 border-b border-blue-800 bg-blue-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative w-full max-w-sm">
                  <i className="fas fa-search absolute left-3 top-3 text-blue-400"></i>
                  <input id="customer-search" type="text" placeholder="輸入姓名或手機號碼搜尋..." value={customerSearch} onChange={e => setCustomerSearch(e.target.value)} className="w-full bg-blue-950 border border-blue-700 rounded-lg pl-10 pr-4 py-2 text-white focus:border-yellow-400 focus:outline-none placeholder-blue-600" />
                </div>
                <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                  <p className="text-xs text-blue-300">在那一列<b className="text-yellow-400">點兩下</b>，查看過去紀錄、標記爽約{currentAdmin?.role === 'main' && '或設為教練；要刪除紀錄請先打開刪除模式'}</p>
                  {currentAdmin?.role === 'main' && (
                    <button onClick={() => setDeleteMode(v => !v)} role="switch" aria-checked={deleteMode}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap ${deleteMode ? 'bg-red-500 border-red-400 text-white hover:bg-red-400' : 'bg-blue-900 border-blue-600 text-blue-200 hover:border-red-400 hover:text-red-300'}`}>
                      <i className={`fas ${deleteMode ? 'fa-lock-open' : 'fa-lock'} mr-1`}></i> 刪除模式：{deleteMode ? '開（按這裡關閉）' : '關'}
                    </button>
                  )}
                  {currentAdmin?.role === 'main' && deleteMode && (() => {
                    const expired = adminBookings.filter(isExpiredUnconfirmed);
                    return expired.length > 0 && (
                      <button onClick={() => deleteRecords(expired, `確定要刪除全部「時間已過、還沒確認」的預約嗎？\n\n共 ${expired.length} 筆，刪除後無法復原。\n（已確認的預約不受影響）`)}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold border border-red-700 bg-red-900 text-red-200 hover:bg-red-600 hover:text-white transition-colors whitespace-nowrap">
                        <i className="fas fa-trash-can mr-1"></i> 刪除全部過期未確認（{expired.length} 筆）
                      </button>
                    );
                  })()}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-blue-100 min-w-[880px]">
                  <thead className="bg-blue-900 text-yellow-500 font-semibold border-b-2 border-blue-800">
                    <tr>
                      <th className="p-4 whitespace-nowrap">姓名</th>
                      <th className="p-4 whitespace-nowrap">手機號碼 / 類型</th>
                      <th className="p-4 text-center whitespace-nowrap">預約次數</th>
                      <th className="p-4 whitespace-nowrap">預約時段</th>
                      <th className="p-4 whitespace-nowrap">最近預約日期</th>
                      <th className="p-4 text-center whitespace-nowrap">爽約</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-blue-800/50">
                    {filteredCustomers.length === 0 ? (
                      <tr><td colSpan="6" className="p-12 text-center text-blue-400 text-lg">{term ? '找不到符合的客人' : { walkin: '還沒有臨打客人', bulk: '還沒有週期預約', coach: currentAdmin?.role === 'main' ? '還沒有教練。到「臨打」或「週期」點兩下客人，再按「設為一般教練」或「設為駐館教練」' : '還沒有教練（由主管理員設定）' }[customerTab]}</td></tr>
                    ) : filteredCustomers.map(c => (
                      <React.Fragment key={c.key}>
                        <tr
                          tabIndex={0}
                          title="點兩下查看過去紀錄"
                          aria-expanded={expandedPhone === c.key}
                          onClick={() => { if (isDoubleTap(c.key)) setExpandedPhone(expandedPhone === c.key ? null : c.key); }}
                          onKeyDown={e => { if (e.key === 'Enter') setExpandedPhone(expandedPhone === c.key ? null : c.key); }}
                          className={`cursor-pointer select-none transition-colors ${expandedPhone === c.key ? 'bg-blue-900/60' : 'hover:bg-blue-900/40'}`}>
                          <td className="p-4 font-bold text-white">{expandedPhone === c.key ? <i className="fas fa-chevron-down mr-2 text-blue-400 text-[12px]"></i> : <i className="fas fa-chevron-right mr-2 text-blue-400 text-[12px]"></i>}{c.name}{lessonTypeOf(c.key, c.name) === 'resident' && <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-900 text-emerald-300 border border-emerald-700 whitespace-nowrap">駐館教練</span>}{lessonTypeOf(c.key, c.name) === 'coach' && <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-yellow-900/60 text-yellow-300 border border-yellow-700 whitespace-nowrap">一般教練</span>}{(() => { const n = c.bookings.filter(b => isUnpaidBulk(b) && isBookingOver(b) && coachTypeOf(b) !== 'resident').length; return n > 0 && <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-900 text-red-300 border border-red-700 whitespace-nowrap">打完未付 {n} 次</span>; })()}</td>
                          <td className="p-4 font-mono text-blue-200">
                            {c.kind === 'bulk' && <span className="px-2 py-1 text-[10px] font-bold rounded bg-purple-900 text-purple-300 border border-purple-700 font-sans">週期預約</span>}
                            {c.kind === 'phone' && c.phone}
                            {c.kind === 'internal' && <>{c.otherPhone || <span className="text-blue-500">—</span>} <span className="ml-1 px-2 py-1 text-[10px] font-bold rounded bg-blue-800 text-blue-300 border border-blue-700 font-sans">後台建立</span></>}
                          </td>
                          <td className="p-4 text-center"><span className="bg-blue-800 text-yellow-400 px-3 py-1 rounded-full font-bold text-xs">{c.bookings.length} 次</span></td>
                          <td className="p-4 text-blue-100">
                            {(() => { const sum = slotSummary(c); return (
                              <div className="space-y-0.5">
                                {sum.lines.map(line => <div key={line} className="text-xs whitespace-nowrap">{line}</div>)}
                                {sum.more > 0 && <div className="text-[11px] text-blue-400">還有 {sum.more} 種時段，點兩下看全部</div>}
                                {sum.next && <div className="text-[11px] text-blue-400">下次 {shortDate(sum.next.date)}（{weekdayOf(sum.next.date)}）</div>}
                              </div>
                            ); })()}
                          </td>
                          <td className="p-4 text-blue-300">{c.lastDate}</td>
                          <td className="p-4 text-center">
                            {c.noShows > 0
                              ? <span className="px-2 py-1 rounded text-xs font-bold bg-red-900 text-red-300 border border-red-700">{c.noShows} 次</span>
                              : <span className="text-blue-600 text-xs">—</span>}
                          </td>
                        </tr>
                        {expandedPhone === c.key && (
                          <tr className="bg-blue-900/30">
                            <td colSpan="6" className="p-4">
                              {(() => {
                                const history = c.bookings.filter(b => b.date <= todayString);
                                const upcoming = c.bookings.filter(b => b.date > todayString).sort((a, b) => a.date.localeCompare(b.date));
                                const upcomingCount = upcoming.length;
                                return (
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-sm font-bold text-yellow-400">過去紀錄（含今天）· {history.length} 筆{upcomingCount > 0 && <span className="text-blue-300 font-normal">　之後的預約 {upcomingCount} 筆列在下面</span>}</p>
                                  <div className="flex flex-wrap gap-2">
                                    {currentAdmin?.role === 'main' && deleteMode && history.some(isExpiredUnconfirmed) && (
                                      <button onClick={() => deleteRecords(history.filter(isExpiredUnconfirmed), `確定要刪除「${c.name}」時間已過、還沒確認的預約嗎？\n\n共 ${history.filter(isExpiredUnconfirmed).length} 筆，刪除後無法復原。`)} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-red-700 bg-red-900 text-red-200 hover:bg-red-600 hover:text-white transition-colors">刪除過期未確認（{history.filter(isExpiredUnconfirmed).length} 筆）</button>
                                    )}
                                    {c.kind === 'bulk' && currentAdmin?.role === 'main' && upcomingCount > 0 && (
                                      <button onClick={() => cancelSeries(c.name)} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-red-700 bg-red-900 text-red-200 hover:bg-red-600 hover:text-white transition-colors">整批取消之後的預約</button>
                                    )}
                                    {currentAdmin?.role === 'main' && [['coach', '設為一般教練'], ['resident', '設為駐館教練']].filter(([type]) => customerCategories[c.key] !== type).map(([type, label]) => (
                                      <button key={type} onClick={() => setCoachType(c.key, type)} className="px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors bg-emerald-800 border-emerald-500 text-white hover:bg-emerald-700">{label}</button>
                                    ))}
                                    {currentAdmin?.role === 'main' && customerCategories[c.key] && (
                                      <button onClick={() => setCoachType(c.key, null)} className="px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors bg-blue-900 border-blue-600 text-blue-200 hover:border-yellow-400">取消教練</button>
                                    )}
                                  </div>
                                </div>
                                {history.length === 0 && <p className="text-xs text-blue-400">還沒有過去的預約紀錄。</p>}
                                {history.map(b => {
                                  const canMark = b.date <= todayString;
                                  return (
                                    <div key={b.id} className={`flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border ${b.noShow ? 'bg-red-950/40 border-red-800' : 'bg-blue-950/60 border-blue-800'}`}>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-medium text-white">{b.date}</span>
                                        <span className="text-blue-300">第 {b.court.join(', ')} 場地</span>
                                        {b.times.map(t => <span key={t} className="bg-blue-800 border border-blue-700 text-yellow-300 px-2 py-0.5 rounded text-xs whitespace-nowrap">{displayTime(t)}</span>)}
                                        {isResidentBooking(b) ? null : isUnpaidBulk(b)
                                          ? <span className={`px-1.5 py-0.5 rounded text-xs font-bold border bg-blue-900 border-blue-700 ${unpaidLabel(b).cls}`}>{unpaidLabel(b).text}</span>
                                          : isExpiredUnconfirmed(b)
                                          ? <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-red-900 text-red-300 border border-red-700">過期未確認</span>
                                          : <span className={`text-xs font-bold ${b.isConfirmed ? 'text-green-400' : 'text-yellow-400'}`}>{b.isConfirmed ? '已確認' : '待確認'}</span>}
                                        {b.transferCode && <span className="text-xs font-mono text-blue-400">後五碼 {b.transferCode}</span>}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2">
                                        {b.isBulk && !isResidentBooking(b) && (
                                          <button onClick={() => toggleConfirmStatus(b.id)} className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${b.isConfirmed ? 'bg-blue-900 border-blue-600 text-blue-200 hover:border-yellow-400' : 'bg-green-700 border-green-500 text-white hover:bg-green-600'}`}>
                                            {coachTypeOf(b) === 'coach' ? (b.isConfirmed ? '改回未付訂金' : '標記已付訂金') : b.isConfirmed ? '改回未付款' : '標記已付款'}
                                          </button>
                                        )}
                                        {canMark ? (
                                          <button onClick={() => toggleNoShow(b.id)} className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${b.noShow ? 'bg-red-500 border-red-400 text-white hover:bg-red-400' : 'bg-blue-900 border-blue-600 text-blue-200 hover:border-red-400 hover:text-red-300'}`}>
                                            {b.noShow ? '已標記爽約（點此取消）' : '標記爽約'}
                                          </button>
                                        ) : <span className="text-xs text-blue-500">尚未到預約日</span>}
                                        {currentAdmin?.role === 'main' && deleteMode && (
                                          <button onClick={() => deleteRecord(b)} aria-label={`刪除 ${b.date} 的紀錄`} title="刪除這筆紀錄" className="px-3 py-1.5 rounded-lg text-xs font-bold border border-red-700 bg-red-900 text-red-200 hover:bg-red-600 hover:text-white transition-colors"><i className="fas fa-trash-can mr-1"></i>刪除</button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                                {upcomingCount > 0 && (
                                  <div className="pt-2 space-y-2">
                                    <p className="text-sm font-bold text-yellow-400">之後的預約 · {upcomingCount} 筆</p>
                                    {upcoming.map(b => (
                                      <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border bg-blue-950/60 border-blue-800">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="font-medium text-white">{b.date}（{weekdayOf(b.date)}）</span>
                                          <span className="text-blue-300">第 {b.court.join(', ')} 場地</span>
                                          {b.times.map(t => <span key={t} className="bg-blue-800 border border-blue-700 text-yellow-300 px-2 py-0.5 rounded text-xs whitespace-nowrap">{displayTime(t)}</span>)}
                                          {isResidentBooking(b) ? null : isUnpaidBulk(b)
                                            ? <span className={`px-1.5 py-0.5 rounded text-xs font-bold border bg-blue-900 border-blue-700 ${unpaidLabel(b).cls}`}>{unpaidLabel(b).text}</span>
                                            : <span className={`text-xs font-bold ${b.isConfirmed ? 'text-green-400' : 'text-yellow-400'}`}>{b.isConfirmed ? (b.isBulk ? (coachTypeOf(b) === 'coach' ? '已付訂金' : '已付款') : '已確認') : '待確認'}</span>}
                                        </div>
                                        {b.isBulk && !isResidentBooking(b) && (
                                          <button onClick={() => toggleConfirmStatus(b.id)} className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${b.isConfirmed ? 'bg-blue-900 border-blue-600 text-blue-200 hover:border-yellow-400' : 'bg-green-700 border-green-500 text-white hover:bg-green-600'}`}>
                                            {coachTypeOf(b) === 'coach' ? (b.isConfirmed ? '改回未付訂金' : '標記已付訂金') : b.isConfirmed ? '改回未付款' : '標記已付款'}
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                                );
                              })()}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 後台 - 檔期表 */}
          {adminTab === 'calendar' && (
            <div className="flex flex-col xl:flex-row gap-6 animate-in fade-in">
              <div className="w-full xl:w-1/3 bg-blue-950 rounded-2xl border border-blue-800 p-5 shadow-2xl h-fit">
                <div className="flex justify-between items-center mb-6">
                  <button onClick={prevMonth} className="p-2 bg-blue-900 hover:bg-yellow-500 hover:text-ink text-blue-300 rounded-lg transition-colors"><i className="fas fa-chevron-left text-[20px]"></i></button>
                  <h3 className="text-lg font-bold text-white">{year} 年 {month + 1} 月</h3>
                  <button onClick={nextMonth} className="p-2 bg-blue-900 hover:bg-yellow-500 hover:text-ink text-blue-300 rounded-lg transition-colors"><i className="fas fa-chevron-right text-[20px]"></i></button>
                </div>

                <div className="grid grid-cols-7 gap-2 mb-2 text-center text-xs font-bold text-blue-400">
                  <div>日</div><div>一</div><div>二</div><div>三</div><div>四</div><div>五</div><div>六</div>
                </div>
                <div className="grid grid-cols-7 gap-2">
                  {calendarDays.map((item, idx) => {
                    if (!item) return <div key={`empty-${idx}`} className="p-2"></div>;
                    const isSelected = selectedGridDate === item.dateStr;
                    const isToday = item.dateStr === todayString;
                    return (
                      <button
                        key={item.dateStr} onClick={() => setSelectedGridDate(item.dateStr)}
                        className={`relative aspect-square flex flex-col items-center justify-center rounded-xl border-2 transition-all p-1
                          ${isSelected ? 'bg-yellow-500 border-yellow-400 text-ink shadow-md scale-105 z-10' : 'bg-blue-900/50 border-blue-800/50 text-white hover:border-yellow-500 hover:bg-blue-800'}`}
                      >
                        <span className={`text-sm font-bold ${isToday && !isSelected ? 'text-yellow-400' : ''}`}>{item.day}</span>
                        {item.count > 0 && <span className={`text-[10px] mt-1 px-1.5 rounded-full font-bold ${isSelected ? 'bg-blue-900 text-yellow-400' : 'bg-yellow-500 text-ink'}`}>{item.count} 筆</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="w-full xl:w-2/3 bg-blue-950 rounded-2xl border border-blue-800 shadow-2xl overflow-hidden flex flex-col">
                <div className="p-5 border-b border-blue-800 bg-blue-900/40 flex justify-between items-center">
                  <h3 className="text-xl font-bold text-yellow-400 flex items-center">
                    <i className="fas fa-calendar-day mr-2 text-[16px]"></i> {selectedGridDate} 檔期表
                  </h3>
                  <div className="flex gap-4 text-xs font-medium flex-wrap justify-end">
                    <span className="flex items-center text-blue-200"><div className="w-3 h-3 bg-blue-900 border border-blue-700 rounded mr-1"></div> 空閒</span>
                    <span className="flex items-center text-purple-300"><div className="w-3 h-3 bg-purple-900 border border-purple-500 rounded mr-1"></div> 暢打</span>
                    <span className="flex items-center text-yellow-400"><div className="w-3 h-3 bg-yellow-900/50 border border-yellow-600 rounded mr-1"></div> 待確認</span>
                    <span className="flex items-center text-green-400"><div className="w-3 h-3 bg-green-900/50 border border-green-500 rounded mr-1"></div> 已確認</span>
                  </div>
                </div>

                <div className="overflow-x-auto overflow-y-auto max-h-[700px] custom-scrollbar relative">
                  <table className="w-full text-center border-collapse min-w-[600px]">
                    <thead className="bg-blue-900 sticky top-0 z-10 shadow-md">
                      <tr>
                        <th className="p-3 text-blue-300 font-bold border-b-2 border-blue-700 w-24 bg-blue-900">時間</th>
                        {[1, 2, 3, 4].map(c => (
                          <th key={c} className="p-3 text-yellow-500 font-bold border-b-2 border-blue-700 bg-blue-900">第 {c} 場地</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {allTimeSlots.map(time => {
                        return (
                          <tr key={time} className="hover:bg-blue-900/30 transition-colors border-b border-blue-800/50">
                            <td className="p-3 font-medium text-blue-200 bg-blue-900/20 whitespace-nowrap text-sm border-r border-blue-800/50">{displayTime(time)}</td>
                            {[1, 2, 3, 4].map(court => {
                              const courtStr = court.toString();

                              const isBlocked = isCourtBlockedByOpenPlay(selectedGridDate, time, courtStr);
                              const booking = bookings.find(b => {
                                const courtArray = Array.isArray(b.court) ? b.court : [b.court];
                                return b.date === selectedGridDate && b.times.includes(time) && courtArray.includes(courtStr);
                              });

                              return (
                                <td key={`${time}-${court}`} className="p-2 border-r border-blue-800/50 last:border-0 relative h-16">
                                  {isBlocked ? (
                                    <div className="w-full h-full flex flex-col justify-center items-center rounded-lg border bg-purple-900/40 border-purple-500/50 text-purple-300 shadow-sm p-1">
                                      <BadmintonIcon className="text-[16px] mb-1 opacity-80" />
                                      <span className="font-bold text-xs">暢打保留</span>
                                    </div>
                                  ) : booking ? (
                                    <div className={`w-full h-full flex flex-col justify-center items-center rounded-lg border shadow-sm p-1 ${booking.isConfirmed ? 'bg-green-900/30 border-green-500/50 text-green-300' : 'bg-yellow-900/30 border-yellow-600/50 text-yellow-400'}`}>
                                      <span className="font-bold text-sm truncate max-w-[100px]" title={booking.name}>{booking.name}</span>
                                      {booking.isConfirmed ? <i className="fas fa-check mt-1 opacity-70 text-[14px]"></i> : <i className="fas fa-clock mt-1 opacity-70 text-[14px]"></i>}
                                    </div>
                                  ) : (
                                    <div className="w-full h-full rounded-lg border border-transparent flex items-center justify-center"><span className="text-blue-800/50 text-xs font-bold select-none">-</span></div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 後台 - 暢打與包場管理 (僅主管理員) */}
          {adminTab === 'openplay' && currentAdmin?.role === 'main' && (
            <div className="bg-blue-950 rounded-2xl border border-blue-800 p-6 shadow-2xl animate-in fade-in space-y-6">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center border-b border-blue-800 pb-4">
                <div>
                  <h3 className="text-xl font-bold text-yellow-400 flex items-center mb-1">
                    <BadmintonIcon className="text-[22px] mr-2" /> 暢打與包場設定
                  </h3>
                  <p className="text-sm text-blue-300">手動調整每日「暢打」的時段與保留場地。時間變長或變短時改時段；遇到全館包場時，可一鍵取消該日暢打。</p>
                </div>
              </div>

              <div className="bg-blue-900/40 p-5 rounded-xl border border-blue-700/50">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-bold text-blue-200 mb-2">1. 選擇要調整的日期</label>
                    <input type="date" value={opManageDate} onChange={e => {
                        setOpManageDate(e.target.value);
                        if (e.target.value) openOpManage(e.target.value);
                    }} className="w-full bg-blue-950 border border-blue-600 rounded-lg p-3 text-white focus:outline-none focus:border-yellow-400 cursor-pointer" />
                    <div className="mt-3 bg-blue-950/80 p-3 rounded-lg border border-blue-800 space-y-2">
                      <p className="text-sm font-bold text-yellow-400">該日暢打時段（可調整）</p>
                      {(() => {
                        const def = rangeOfTimes(defaultOpenPlayTimes(opManageDate));
                        const isDefault = editingOpRange.start === def.start && editingOpRange.end === def.end;
                        const day = new Date(opManageDate).getDay();
                        const firstHour = day === 0 || day === 6 ? 7 : 9;
                        const selCls = 'bg-blue-900 border border-blue-600 rounded-lg p-2 text-white focus:outline-none focus:border-yellow-400 cursor-pointer';
                        return (<>
                          <div className="flex flex-wrap items-center gap-2 text-sm text-blue-200">
                            <label className="sr-only" htmlFor="op-start">開始</label>
                            <select id="op-start" value={editingOpRange.start} onChange={e => { const start = parseInt(e.target.value, 10); setEditingOpRange(r => ({ start, end: Math.max(r.end, start + 1) })); }} className={selCls}>
                              {Array.from({ length: 22 - firstHour }, (_, i) => firstHour + i).map(h => <option key={h} value={h}>{pad2(h)}:00</option>)}
                            </select>
                            <span>到</span>
                            <label className="sr-only" htmlFor="op-end">結束</label>
                            <select id="op-end" value={editingOpRange.end} onChange={e => setEditingOpRange(r => ({ ...r, end: parseInt(e.target.value, 10) }))} className={selCls}>
                              {Array.from({ length: 22 - editingOpRange.start }, (_, i) => editingOpRange.start + 1 + i).map(h => <option key={h} value={h}>{pad2(h)}:00</option>)}
                            </select>
                            <span className="text-blue-400">（{editingOpRange.end - editingOpRange.start} 小時）</span>
                          </div>
                          <p className="text-xs text-blue-400">
                            預設 {pad2(def.start)}:00～{pad2(def.end)}:00{isDefault ? '（目前是預設）' : <>　<button type="button" onClick={() => setEditingOpRange(def)} className="text-yellow-400 underline underline-offset-2">恢復預設時段</button></>}
                          </p>
                        </>);
                      })()}
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between items-end mb-3">
                      <label className="block text-sm font-bold text-blue-200">2. 勾選當日要保留做「暢打」的場地</label>
                      <button onClick={() => setEditingOpCourts([])} className="px-3 py-1.5 bg-red-950/80 text-red-400 border border-red-800 rounded-lg hover:bg-red-500 hover:text-white transition-colors text-xs font-bold flex items-center shadow-sm">
                        <i className="fas fa-ban mr-1"></i> 全部取消 (包場模式)
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3 mb-4">
                      {[1, 2, 3, 4].map(court => {
                        const cStr = court.toString();
                        const isSelected = editingOpCourts.includes(cStr);
                        const isBookedByUser = bookings.some(b => b.date === opManageDate && b.court.includes(cStr) && b.times.some(t => timesOfRange(editingOpRange).includes(t)));

                        return (
                          <label key={court} className={`relative flex flex-col items-center justify-center p-4 rounded-xl border-2 cursor-pointer transition-all ${isSelected ? 'bg-purple-900/50 border-purple-400 shadow-md' : 'bg-blue-900/50 border-blue-700 hover:border-purple-400'}`}>
                            <input type="checkbox" checked={isSelected} className="hidden" onChange={() => {
                              if (isSelected) setEditingOpCourts(editingOpCourts.filter(c => c !== cStr));
                              else setEditingOpCourts([...editingOpCourts, cStr].sort());
                            }} />
                            <span className={`text-lg font-bold mb-1 ${isSelected ? 'text-purple-300' : 'text-blue-200'}`}>第 {court} 場地</span>
                            <div className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${isSelected ? 'bg-purple-500 border-purple-400' : 'bg-blue-950 border-blue-600'}`}>
                              {isSelected && <i className="fas fa-check text-white text-xs"></i>}
                            </div>
                            {isBookedByUser && <span className="absolute top-1 right-1 text-[10px] bg-red-900 text-red-300 px-1.5 rounded-full border border-red-800">已被預約</span>}
                          </label>
                        );
                      })}
                    </div>

                    <button onClick={async () => {
                      const newTimes = timesOfRange(editingOpRange);
                      const isDefault = newTimes.join() === defaultOpenPlayTimes(opManageDate).join();
                      const courts = [...editingOpCourts].sort();
                      // 新的暢打時段與場地，和已經有人預約的時段重疊：先提醒（已經預約的不會被取消）
                      const clashes = bookings.filter(b => b.date === opManageDate && b.court.some(c => courts.includes(c)) && b.times.some(t => newTimes.includes(t)));
                      if (clashes.length > 0 && !confirm(`這個時段與場地已經有 ${clashes.length} 筆預約：\n\n${clashes.map(b => `${b.name}　${b.times.map(displayTime).join('、')}　第 ${b.court.join(', ')} 場`).join('\n')}\n\n儲存後這些預約不會被取消，請自行和客人協調或移動場地。確定要儲存嗎？`)) return;
                      const row = { date: opManageDate, courts };
                      if (!isDefault) row.times = newTimes;
                      else if (opTimesSupported !== false) row.times = null;
                      let { error } = await db.from('open_play_overrides').upsert(row);
                      // 還沒執行 024：時段是預設就只存場地
                      if (error && isDefault && /times/.test(error.message || '')) ({ error } = await db.from('open_play_overrides').upsert({ date: opManageDate, courts }));
                      refreshAll();
                      if (error) { alert(/times/.test(error.message || '') ? '資料庫還沒有調整暢打時間的功能，請先在 Supabase 執行 024_open_play_times.sql' : errorText(error)); return; }
                      alert(`${opManageDate} 暢打設定成功！\n時段：${pad2(editingOpRange.start)}:00～${pad2(editingOpRange.end)}:00\n場地：${courts.length ? `第 ${courts.join('、')} 場` : '不保留（包場）'}`);
                    }} className="w-full py-3 bg-yellow-500 text-ink font-bold rounded-xl hover:bg-yellow-400 transition-shadow shadow-lg flex items-center justify-center">
                      <i className="fas fa-save mr-2 text-[18px]"></i> 儲存此日設定
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 後台 - 設定 */}
          {adminTab === 'settings' && currentAdmin?.role === 'main' && (
            <div className="bg-blue-950 rounded-2xl border border-blue-800 p-6 shadow-2xl space-y-6">
              <h3 className="text-xl font-bold text-yellow-400 flex items-center border-b border-blue-800 pb-4">
                <i className="fas fa-cog mr-2 text-[22px]"></i> 設定
              </h3>

              {dbUsage && (() => {
                const mb = dbUsage.database_bytes / 1048576, limitMb = dbUsage.limit_bytes / 1048576, pct = Number(dbUsage.percent);
                const level = pct >= 80 ? 'danger' : pct >= 60 ? 'warn' : 'ok';
                return (
                  <div className={`p-4 rounded-xl border ${level === 'danger' ? 'bg-red-950/60 border-red-700' : level === 'warn' ? 'bg-yellow-900/30 border-yellow-600' : 'bg-blue-900/40 border-blue-700/50'}`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h4 className="text-white font-bold flex items-center"><i className="fas fa-database text-yellow-500 mr-2"></i> 資料庫空間</h4>
                      <p className="text-sm text-blue-100 tabular-nums">已使用 <b className="text-white">{mb.toFixed(1)} MB</b> / {limitMb} MB（{pct}%）</p>
                    </div>
                    <div className="h-2.5 mt-2 rounded-full bg-blue-950 overflow-hidden border border-blue-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="資料庫空間使用率">
                      <div className={`h-full rounded-full ${level === 'danger' ? 'bg-red-500' : level === 'warn' ? 'bg-yellow-500' : 'bg-green-500'}`} style={{ width: `${Math.max(1, Math.min(100, pct))}%` }}></div>
                    </div>
                    <p className="text-xs text-blue-300 mt-2">
                      {level === 'ok' ? '空間充足。每週一的自動檢查會一起看用量，超過 60% 會通知你。'
                        : level === 'warn' ? '已經用了六成以上，建議先匯出舊年度的財務報表備份，再開 Claude Code 對話討論要不要清理舊資料。'
                        : '空間快滿了！請盡快開 Claude Code 對話處理（清理舊資料或升級 Supabase 方案），滿了之後客人會無法預約。'}
                    </p>
                  </div>
                );
              })()}


              <div className="p-4 rounded-xl border bg-blue-900/40 border-blue-700/50 space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-white font-bold flex items-center"><i className="fas fa-desktop text-yellow-500 mr-2"></i> 副管理員可以使用的電腦</h4>
                  {devices && <p className={`text-sm font-bold ${devices.some(d => d.token === DEVICE_TOKEN) ? 'text-green-400' : 'text-blue-300'}`}>這台裝置：{devices.some(d => d.token === DEVICE_TOKEN) ? '已授權' : '未授權'}</p>}
                </div>
                <p className="text-xs text-blue-300">副管理員只能在這裡列出的電腦登入後台；在其他電腦或手機登入會被擋下，也看不到任何預約資料。主管理員不受限制。</p>
                {devices === undefined ? (
                  <p className="text-sm text-blue-400">讀取中…</p>
                ) : devices === null ? (
                  <p className="text-sm text-yellow-300 bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-3">資料庫還沒有這個功能，請先在 Supabase 執行 019_sub_admin_devices.sql。</p>
                ) : (
                  <>
                    {devices.length === 0
                      ? <p className="text-sm text-red-300">還沒有授權任何電腦，副管理員目前無法登入。</p>
                      : (
                        <ul className="divide-y divide-blue-800/60 border border-blue-800 rounded-lg">
                          {devices.map(d => (
                            <li key={d.token} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                              <span className="text-white text-sm font-medium">{d.label || '未命名'}{d.token === DEVICE_TOKEN && <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-green-900 text-green-300 border border-green-700">這台</span>}<span className="ml-2 text-xs text-blue-400">{d.created_at.slice(0, 10)} 授權</span></span>
                              <button type="button" onClick={() => revokeDevice(d)} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-red-700 bg-red-900 text-red-200 hover:bg-red-600 hover:text-white transition-colors">取消授權</button>
                            </li>
                          ))}
                        </ul>
                      )}
                    <p className="text-xs text-blue-300">已授權 {devices.length} / {MAX_DEVICES} 台</p>
                    {!devices.some(d => d.token === DEVICE_TOKEN) && devices.length >= MAX_DEVICES && (
                      <p className="text-sm text-yellow-300">已經授權 {MAX_DEVICES} 台（上限）。要授權這台，請先在上面取消一台不用的。</p>
                    )}
                    {!devices.some(d => d.token === DEVICE_TOKEN) && devices.length < MAX_DEVICES && (
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="grow max-w-xs">
                          <label htmlFor="device-label" className="block text-xs text-blue-300 mb-1">這台電腦的名稱</label>
                          <input id="device-label" type="text" maxLength={30} value={deviceLabel} onChange={e => setDeviceLabel(e.target.value)} className="w-full bg-blue-950 border border-blue-600 rounded-lg p-2.5 text-white focus:outline-none focus:border-yellow-400" />
                        </div>
                        <button type="button" onClick={approveThisDevice} className="px-4 py-2.5 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400">授權這台電腦</button>
                      </div>
                    )}
                    <p className="text-xs text-blue-400">要授權店裡的公用電腦：在那台電腦用主管理員登入（不要勾「保持登入」），到這裡按「授權這台電腦」，再按「退出」。清除瀏覽器資料或換瀏覽器後要重新授權。</p>
                  </>
                )}
                {deviceNotice && <p className="text-sm text-yellow-300" role="status">{deviceNotice}</p>}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <form onSubmit={handlePasswordUpdate} className="bg-blue-900/40 p-5 rounded-xl border border-blue-700/50 space-y-4">
                  <h4 className="text-white font-bold flex items-center"><i className="fas fa-key text-yellow-500 mr-2"></i> 修改我的密碼</h4>
                  <p className="text-xs text-blue-300 break-all">登入帳號：{currentAdmin?.email}</p>
                  <div>
                    <label htmlFor="settings-new-password" className="block text-sm text-blue-200 mb-1">新密碼（至少 8 碼）</label>
                    <input id="settings-new-password" type="password" autoComplete="new-password" value={newPassword} onChange={e => { setNewPassword(e.target.value); setPwdNotice(''); }} className="w-full bg-blue-950 border border-blue-600 rounded-lg p-3 text-white focus:outline-none focus:border-yellow-400" />
                  </div>
                  <div>
                    <label htmlFor="settings-new-password-2" className="block text-sm text-blue-200 mb-1">再輸入一次新密碼</label>
                    <input id="settings-new-password-2" type="password" autoComplete="new-password" value={newPassword2} onChange={e => { setNewPassword2(e.target.value); setPwdNotice(''); }} className="w-full bg-blue-950 border border-blue-600 rounded-lg p-3 text-white focus:outline-none focus:border-yellow-400" />
                  </div>
                  {pwdNotice && <p className="text-yellow-300 text-sm font-medium">{pwdNotice}</p>}
                  <button type="submit" disabled={authBusy} className="w-full py-2.5 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400 disabled:opacity-50">{authBusy ? '儲存中…' : '儲存新密碼'}</button>
                </form>

                {currentAdmin?.role === 'main' && (
                  <div className="bg-blue-900/40 p-5 rounded-xl border border-blue-700/50 space-y-4">
                    <h4 className="text-white font-bold flex items-center"><i className="fas fa-users text-yellow-500 mr-2"></i> 副管理員</h4>
                    <p className="text-xs text-blue-300 leading-relaxed">副管理員可以查看預約、勾選確認與標記爽約，不能刪除或新增預約、修改暢打設定與店家資訊。</p>
                    <ul className="space-y-2">
                      {admins.filter(a => a.role === 'sub').length === 0 && <li className="text-xs text-blue-400">目前沒有副管理員。</li>}
                      {admins.filter(a => a.role === 'sub').map(a => (
                        <li key={a.email} className="bg-blue-950/60 border border-blue-800 rounded-lg px-3 py-2 text-sm space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-white break-all">{a.email}</span>
                            <div className="flex gap-1.5">
                              <button onClick={() => { setPwdEditEmail(pwdEditEmail === a.email ? null : a.email); setPwdEditValue(''); }} className="text-xs px-2 py-1 rounded bg-blue-800 text-blue-100 border border-blue-600 hover:bg-blue-700 whitespace-nowrap">改密碼</button>
                              <button onClick={() => revokeSubAdmin(a.email)} className="text-xs px-2 py-1 rounded bg-red-900 text-red-300 border border-red-700 hover:bg-red-700 hover:text-white whitespace-nowrap">移除</button>
                            </div>
                          </div>
                          {pwdEditEmail === a.email && (
                            <form onSubmit={saveSubAdminPassword} className="flex gap-2">
                              <input id="sub-admin-new-password" type="text" autoComplete="off" placeholder="新密碼（至少 8 碼）" value={pwdEditValue} onChange={e => setPwdEditValue(e.target.value)} className="flex-1 min-w-0 bg-blue-950 border border-blue-600 rounded-lg p-2 text-white font-mono focus:outline-none focus:border-yellow-400" />
                              <button type="submit" disabled={subBusy} className="px-3 py-2 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400 whitespace-nowrap disabled:opacity-50">儲存</button>
                            </form>
                          )}
                        </li>
                      ))}
                    </ul>
                    <form onSubmit={createSubAdmin} className="space-y-2 border-t border-blue-800 pt-4">
                      <p className="text-sm text-white font-bold">新增副管理員</p>
                      <input id="sub-admin-email" type="email" required autoComplete="off" placeholder="員工的 Email（忘記密碼時會寄到這裡）" value={subEmail} onChange={e => setSubEmail(e.target.value)} className="w-full bg-blue-950 border border-blue-600 rounded-lg p-2.5 text-white focus:outline-none focus:border-yellow-400" />
                      <input id="sub-admin-password" type="text" required autoComplete="off" placeholder="設定密碼（至少 8 碼）" value={subPassword} onChange={e => setSubPassword(e.target.value)} className="w-full bg-blue-950 border border-blue-600 rounded-lg p-2.5 text-white font-mono focus:outline-none focus:border-yellow-400" />
                      <button type="submit" disabled={subBusy} className="w-full py-2.5 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400 disabled:opacity-50">{subBusy ? '處理中…' : '建立副管理員'}</button>
                    </form>
                  </div>
                )}

                {currentAdmin?.role === 'main' && (
                  <form onSubmit={saveShop} className="bg-blue-900/40 p-5 rounded-xl border border-blue-700/50 space-y-4 md:col-span-2">
                    <h4 className="text-white font-bold flex items-center"><i className="fas fa-money-bill-wave text-yellow-500 mr-2"></i> 店家資訊</h4>
                    <p className="text-xs text-blue-300">顯示在客人預約頁的匯款資訊與聯絡電話。更換帳號時改這裡即可。</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {[
                        ['bankCode', 'shop-bank-code', '銀行代碼', 'numeric'],
                        ['bankName', 'shop-bank-name', '銀行名稱', 'text'],
                        ['accountNumber', 'shop-account', '轉入帳號', 'numeric'],
                        ['contactPhone', 'shop-phone', '聯絡電話', 'tel'],
                      ].map(([key, id, label, mode]) => (
                        <div key={key}>
                          <label htmlFor={id} className="block text-sm text-blue-200 mb-1">{label}</label>
                          <input id={id} type="text" inputMode={mode} value={shopForm[key]} onChange={e => { setShopForm({ ...shopForm, [key]: e.target.value }); setShopNotice(''); }} className="w-full bg-blue-950 border border-blue-600 rounded-lg p-3 text-white font-mono focus:outline-none focus:border-yellow-400" />
                        </div>
                      ))}
                    </div>
                    {shopNotice && <p className="text-yellow-300 text-sm font-medium">{shopNotice}</p>}
                    <button type="submit" className="w-full sm:w-auto px-6 py-2.5 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400">儲存店家資訊</button>
                  </form>
                )}

                {currentAdmin?.role === 'main' && (
                  <div className="bg-blue-900/40 p-5 rounded-xl border border-blue-700/50 space-y-3 md:col-span-2">
                    <h4 className="text-white font-bold flex items-center"><i className="fas fa-file-contract text-yellow-500 mr-2"></i> 預約系統使用條款</h4>
                    <p className="text-xs text-blue-300 leading-relaxed">
                      客人在預約網頁看到、送出前要勾選同意的條款。直接在下面修改文字：<br/>
                      ・「一、」「二、」這樣開頭的一行是<b className="text-yellow-400">標題</b>；「・」開頭的一行是<b className="text-yellow-400">小項目</b>；其他每一行是一段。<br/>
                      ・先按「預覽」看看客人會看到什麼，再按「儲存」。儲存後版本日期會自動改成今天。<br/>
                      ・{customTerms ? `目前使用的是 ${customTerms.updated || ''} 儲存的版本。` : '目前使用的是系統預設的版本。'}注意：條款裡寫的電話、天數不會跟著「店家資訊」自動改，改了要記得一起改這裡。
                    </p>
                    <textarea aria-label="使用條款內容" value={termsForm} onChange={e => { setTermsForm(e.target.value); setTermsNotice(''); }} rows={18} className="w-full bg-blue-950 border border-blue-600 rounded-lg p-3 text-white text-sm leading-relaxed focus:outline-none focus:border-yellow-400 custom-scrollbar" />
                    {termsNotice && <p className="text-yellow-300 text-sm font-medium">{termsNotice}</p>}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setTermsPreview(termsForm)} className="px-5 py-2.5 rounded-lg border border-blue-500 bg-blue-900 text-blue-100 font-bold hover:border-yellow-400">預覽</button>
                      <button type="button" onClick={saveTerms} className="px-6 py-2.5 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400">儲存使用條款</button>
                      <button type="button" onClick={() => { if (confirm('要把下面的文字換回系統預設的條款嗎？\n\n（換回後還要按「儲存」才會生效）')) { setTermsForm(defaultTermsText(shop.contactPhone)); setTermsNotice('已換回預設內容，按「儲存使用條款」才會生效'); } }} className="px-5 py-2.5 rounded-lg border border-blue-600 text-blue-300 font-bold hover:text-white">還原成預設內容</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

        </div>

        {/* 後台 MODAL: 新增預約（單次 / 週期） */}
        {moveData && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => !moveSaving && setMoveData(null)}>
            <div role="dialog" aria-modal="true" aria-labelledby="move-title" className="bg-blue-950 rounded-2xl w-full max-w-2xl border border-blue-700 shadow-2xl max-h-[90vh] overflow-y-auto custom-scrollbar" onClick={e => e.stopPropagation()}>
              <div className="p-5 border-b border-blue-800 flex justify-between items-center bg-blue-900/50 rounded-t-2xl">
                <h3 id="move-title" className="text-xl font-bold text-yellow-400 flex items-center">
                  <i className="fas fa-arrows-alt mr-2 text-[20px]"></i> 移動預約
                </h3>
                <button onClick={() => setMoveData(null)} aria-label="關閉" className="text-blue-300 hover:text-white bg-blue-900 hover:bg-red-500 rounded-full p-1.5 transition-colors"><i className="fas fa-times text-[20px]"></i></button>
              </div>

              <div className="p-6 space-y-5">
                <div className="bg-blue-900 border border-blue-700 rounded-lg p-4 text-sm">
                  <p className="text-white font-bold text-base mb-1">{moveData.booking.name} <span className="text-blue-300 font-mono font-normal text-sm ml-1">{moveData.booking.userPhone}</span></p>
                  <p className="text-blue-200">原本：{moveData.booking.date}　{moveData.booking.times.map(displayTime).join('、')}　第 {moveData.booking.court.join(', ')} 場</p>
                  <p className="text-blue-400 text-xs mt-1">姓名、電話、匯款後五碼與確認狀態都不會改變。</p>
                </div>

                <div>
                  <label htmlFor="move-date" className="block text-sm font-medium text-blue-200 mb-1.5">新日期</label>
                  <input id="move-date" type="date" min={todayString} value={moveData.date} onChange={e => setMoveData({ ...moveData, date: e.target.value })} className="w-full bg-blue-900 border border-blue-700 rounded-lg p-3 text-white focus:border-yellow-400 focus:outline-none cursor-pointer" />
                </div>

                <div>
                  <label className="block text-sm font-medium text-blue-200 mb-2">新時段 (可複選)</label>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 max-h-48 overflow-y-auto custom-scrollbar pr-2">
                    {allTimeSlots.map(time => {
                      const selected = moveData.times.includes(time);
                      const full = !!moveData.date && ['1', '2', '3', '4'].every(c => moveCellIssue(moveData.date, time, c));
                      return (
                        <button key={time} type="button" onClick={() => {
                          const times = selected ? moveData.times.filter(t => t !== time) : [...moveData.times, time];
                          setMoveData({ ...moveData, times });
                        }} className={`py-2 px-1 rounded-lg border text-xs font-medium transition-colors ${selected ? 'bg-yellow-500 border-yellow-400 text-ink' : full ? 'bg-blue-950 border-blue-800 text-blue-500 line-through' : 'bg-blue-900 border-blue-700 text-blue-100 hover:border-yellow-400'}`}>
                          {displayTime(time)}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-blue-400 mt-1.5">劃線的時段四個場地都沒空。</p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-blue-200 mb-2">新場地 <span className="text-blue-400 text-xs">{moveData.booking.court.length === 1 ? '(點一下直接換到該場地)' : `(要選 ${moveData.booking.court.length} 個場地，跟原本一樣多)`}</span></label>
                  <div className="grid grid-cols-4 gap-2 sm:gap-3">
                    {['1', '2', '3', '4'].map(c => {
                      const selected = moveData.courts.includes(c);
                      const issue = moveData.date ? moveData.times.map(t => moveCellIssue(moveData.date, t, c)).find(Boolean) : '';
                      return (
                        <button key={c} type="button" onClick={() => {
                          const need = moveData.booking.court.length;
                          // 原本訂一個場：直接換場（不會變成兩個場）；訂多個場：場地數量要跟原本一樣
                          let courts;
                          if (need === 1) courts = [c];
                          else if (selected) courts = moveData.courts.filter(x => x !== c);
                          else if (moveData.courts.length < need) courts = [...moveData.courts, c];
                          else { alert(`原本訂 ${need} 個場地，請先取消一個再選新的。`); return; }
                          setMoveData({ ...moveData, courts });
                        }} className={`py-2.5 rounded-lg border-2 font-bold transition-all flex flex-col items-center leading-tight ${selected ? (issue ? 'bg-red-600 border-red-400 text-white' : 'bg-yellow-500 border-yellow-400 text-ink') : issue ? 'bg-blue-950 border-blue-800 text-blue-500' : 'bg-blue-900 border-blue-700 text-white hover:border-yellow-400'}`}>
                          第 {c} 場
                          <span className="text-[10px] font-medium mt-0.5">{issue ? '有衝突' : '空'}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {moveConflicts.length > 0 && (
                  <div className="bg-red-950/50 border border-red-800 rounded-lg p-4">
                    <h4 className="text-red-400 font-bold flex items-center mb-2"><i className="fas fa-exclamation-triangle mr-1 text-[18px]"></i> 新位置有衝突，不能移動</h4>
                    <ul className="text-xs text-red-300 list-disc list-inside max-h-24 overflow-y-auto custom-scrollbar">
                      {moveConflicts.map((msg, i) => <li key={i}>{msg}</li>)}
                    </ul>
                  </div>
                )}
              </div>

              <div className="p-5 border-t border-blue-800 flex justify-end gap-3 bg-blue-900/30 rounded-b-2xl">
                <button onClick={() => setMoveData(null)} className="px-5 py-2 rounded-lg text-blue-200 hover:text-white hover:bg-blue-800 transition-colors">取消</button>
                <button onClick={handleMove} disabled={moveSaving || moveUnchanged || !moveCourtCountOk || moveConflicts.length > 0 || !moveData.date || moveData.times.length === 0 || moveData.courts.length === 0} className="px-6 py-2 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400 transition-colors shadow-lg disabled:opacity-40 disabled:cursor-not-allowed">{moveSaving ? '移動中…' : '確定移動'}</button>
              </div>
            </div>
          </div>
        )}

        {showBulkModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm custom-scrollbar overflow-y-auto">
            <div className="bg-blue-950 w-full max-w-2xl rounded-2xl border border-blue-700 shadow-2xl my-8 relative">
              <div className="p-5 border-b border-blue-800 flex justify-between items-center bg-blue-900/50 rounded-t-2xl">
                <h3 className="text-xl font-bold text-yellow-400 flex items-center">
                  <i className="fas fa-calendar-alt mr-2 text-[22px]"></i> 新增預約
                </h3>
                <button onClick={() => setShowBulkModal(false)} className="text-blue-300 hover:text-white bg-blue-900 hover:bg-red-500 rounded-full p-1.5 transition-colors"><i className="fas fa-times text-[20px]"></i></button>
              </div>

              <div className="p-6 space-y-5">
                <div className="grid grid-cols-2 gap-2 bg-blue-900 rounded-lg p-1 border border-blue-700" role="radiogroup" aria-label="預約類型">
                  {[['single', '單次（指定一天）'], ['bulk', '週期（月繳、季繳…）']].map(([mode, label]) => (
                    <button key={mode} type="button" role="radio" aria-checked={bulkData.mode === mode} onClick={() => { setBulkData({ ...bulkData, mode }); setBulkConflicts([]); }} className={`py-2.5 rounded-md text-sm font-bold transition-all ${bulkData.mode === mode ? 'bg-yellow-500 text-ink shadow' : 'text-blue-300 hover:text-white'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {bulkData.mode === 'single' && <p className="text-xs text-blue-300 -mt-2">例如電話預約或教練單次授課：不限 {BOOKING_DAYS} 天內、不需匯款後五碼，建立後直接是「已確認」。</p>}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="admin-booking-name" className="block text-sm font-medium text-blue-200 mb-1.5">預約人姓名 / 標籤</label>
                    <input id="admin-booking-name" type="text" placeholder={bulkData.mode === 'single' ? '例：陳先生' : '例：王先生-季繳'} value={bulkData.name} onChange={e => setBulkData({...bulkData, name: e.target.value})} className="w-full bg-blue-900 border border-blue-700 rounded-lg p-3 text-white focus:border-yellow-400 focus:outline-none" />
                  </div>
                  {bulkData.mode === 'single' ? (
                  <div>
                    <label htmlFor="admin-booking-phone" className="block text-sm font-medium text-blue-200 mb-1.5">電話 <span className="text-blue-400 text-xs">(選填)</span></label>
                    <input id="admin-booking-phone" type="tel" inputMode="tel" placeholder="例：0912345678" value={bulkData.phone} onChange={e => setBulkData({...bulkData, phone: e.target.value})} className="w-full bg-blue-900 border border-blue-700 rounded-lg p-3 text-white font-mono focus:border-yellow-400 focus:outline-none" />
                  </div>
                  ) : (
                  <div>
                    <label htmlFor="admin-booking-weeks" className="block text-sm font-medium text-blue-200 mb-1.5">要排幾週</label>
                    <select id="admin-booking-weeks" value={bulkData.customWeeks ? 'custom' : bulkData.weeks} onChange={e => setBulkData(e.target.value === 'custom' ? {...bulkData, customWeeks: true} : {...bulkData, customWeeks: false, weeks: parseInt(e.target.value)})} className="w-full bg-blue-900 border border-blue-700 rounded-lg p-3 text-white focus:border-yellow-400 focus:outline-none cursor-pointer">
                      <option value={4}>月繳 (4週)</option>
                      <option value={12}>季繳 (12週)</option>
                      <option value={24}>半年繳 (24週)</option>
                      <option value={48}>年繳 (48週)</option>
                      <option value="custom">自訂週數</option>
                    </select>
                    {bulkData.customWeeks && (
                      <div className="flex items-center gap-2 mt-2">
                        <input type="number" inputMode="numeric" min="1" max="52" aria-label="自訂週數" value={Number.isNaN(bulkData.weeks) ? '' : bulkData.weeks} onChange={e => setBulkData({...bulkData, weeks: parseInt(e.target.value, 10)})} className="w-24 bg-blue-900 border border-blue-700 rounded-lg p-2.5 text-white text-center focus:border-yellow-400 focus:outline-none" />
                        <span className="text-sm text-blue-200">週（1 到 52）</span>
                      </div>
                    )}
                  </div>
                  )}
                </div>

                {bulkData.mode === 'single' && currentAdmin?.role === 'main' && (
                  <div>
                    <span className="block text-sm font-medium text-blue-200 mb-1.5">預約對象</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="預約對象">
                      {[['paid', '一般客人', '列表顯示為臨打'], ['coach', '一般教練授課', '列表顯示為一般教練'], ['resident', '駐館教練授課', '列表顯示為駐館教練']].map(([payer, label, hint]) => (
                        <button key={payer} type="button" role="radio" aria-checked={bulkData.payer === payer} onClick={() => setBulkData({ ...bulkData, payer })}
                          className={`text-left p-3 rounded-lg border-2 transition-all ${bulkData.payer === payer ? 'bg-yellow-500 border-yellow-400 text-ink' : 'bg-blue-900 border-blue-700 text-white hover:border-yellow-400'}`}>
                          <span className="block font-bold text-sm">{label}</span>
                          <span className={`block text-[11px] mt-0.5 ${bulkData.payer === payer ? '' : 'text-blue-300'}`}>{hint}</span>
                        </button>
                      ))}
                    </div>
                    {bulkData.payer !== 'paid' && <p className="text-[11px] text-blue-400 mt-1.5">建立後「{bulkData.name.trim() || '這個名稱'}」會放到客人名單的「教練」。同一位教練請用相同的名字，系統才會認得。</p>}
                  </div>
                )}

                {bulkData.mode === 'bulk' && (
                  <div>
                    <span className="block text-sm font-medium text-blue-200 mb-1.5">預約對象與付款</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="預約對象與付款">
                      {[['paid', '一般週期', '月繳、季繳…已先付清'], ['coach', '一般教練', '每次使用日前 3 天付訂金，沒付會提醒'], ['resident', '駐館教練', '不用付訂金，直接排場']].map(([payer, label, hint]) => (
                        <button key={payer} type="button" role="radio" aria-checked={bulkData.payer === payer} onClick={() => setBulkData({ ...bulkData, payer })}
                          className={`text-left p-3 rounded-lg border-2 transition-all ${bulkData.payer === payer ? 'bg-yellow-500 border-yellow-400 text-ink' : 'bg-blue-900 border-blue-700 text-white hover:border-yellow-400'}`}>
                          <span className="block font-bold text-sm">{label}</span>
                          <span className={`block text-[11px] mt-0.5 ${bulkData.payer === payer ? '' : 'text-blue-300'}`}>{hint}</span>
                        </button>
                      ))}
                    </div>
                    {bulkData.payer !== 'paid' && <p className="text-[11px] text-blue-400 mt-1.5">建立後「{bulkData.name.trim() || '這個名稱'}」會自動放到客人名單的「教練」。</p>}
                  </div>
                )}

                <div>
                  <label htmlFor="admin-booking-date" className="block text-sm font-medium text-blue-200 mb-1.5">{bulkData.mode === 'single' ? '預約日期' : '首次預約日期'}</label>
                  <input id="admin-booking-date" type="date" min={todayString} value={bulkData.startDate} onChange={e => setBulkData({...bulkData, startDate: e.target.value})} className="w-full bg-blue-900 border border-blue-700 rounded-lg p-3 text-white focus:border-yellow-400 focus:outline-none cursor-pointer" />
                </div>

                <div>
                  <label className="block text-sm font-medium text-blue-200 mb-2">預約時段 (可複選)</label>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 max-h-48 overflow-y-auto custom-scrollbar pr-2">
                    {allTimeSlots.map(time => {
                      const selected = bulkData.times.includes(time);
                      return (
                        <button key={time} type="button" onClick={() => {
                          const newTimes = selected ? bulkData.times.filter(t => t !== time) : [...bulkData.times, time];
                          setBulkData({...bulkData, times: newTimes});
                        }} className={`py-2 px-1 rounded-lg border text-xs font-medium transition-colors ${selected ? 'bg-yellow-500 border-yellow-400 text-ink' : 'bg-blue-900 border-blue-700 text-blue-100 hover:border-yellow-400'}`}>
                          {displayTime(time)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-blue-200 mb-2">預約場地 (可複選)</label>
                  <div className="flex gap-3">
                    {[1, 2, 3, 4].map(c => {
                      const cStr = c.toString();
                      const selected = bulkData.courts.includes(cStr);
                      return (
                        <button key={c} type="button" onClick={() => {
                          const newCourts = selected ? bulkData.courts.filter(court => court !== cStr) : [...bulkData.courts, cStr];
                          setBulkData({...bulkData, courts: newCourts});
                        }} className={`flex-1 py-3 rounded-lg border-2 font-bold transition-all ${selected ? 'bg-yellow-500 border-yellow-400 text-ink' : 'bg-blue-900 border-blue-700 text-white hover:border-yellow-400'}`}>
                          第 {c} 場
                        </button>
                      );
                    })}
                  </div>
                </div>

                {bulkConflicts.length > 0 && (
                  <div className="bg-red-950/50 border border-red-800 rounded-lg p-4">
                    <h4 className="text-red-400 font-bold flex items-center mb-2"><i className="fas fa-exclamation-triangle mr-1 text-[18px]"></i> 建立失敗：發現時段衝突！</h4>
                    <p className="text-sm text-red-200 mb-2">以下日期/場地已被其他人預約(或被設定為暢打)，請手動調整或清理後再試：</p>
                    <ul className="text-xs text-red-300 list-disc list-inside max-h-24 overflow-y-auto custom-scrollbar">
                      {bulkConflicts.map((msg, i) => <li key={i}>{msg}</li>)}
                    </ul>
                  </div>
                )}
              </div>

              <div className="p-5 border-t border-blue-800 flex justify-end gap-3 bg-blue-900/30 rounded-b-2xl">
                <button onClick={() => setShowBulkModal(false)} className="px-5 py-2 rounded-lg text-blue-200 hover:text-white hover:bg-blue-800 transition-colors">取消</button>
                <button onClick={handleBulkSubmit} className="px-6 py-2 bg-yellow-500 text-ink font-bold rounded-lg hover:bg-yellow-400 transition-colors shadow-lg">{bulkData.mode === 'single' ? '建立預約' : `自動產生 ${Number.isNaN(bulkData.weeks) ? '' : bulkData.weeks} 筆預約`}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const stepsTitle = ['選擇日期', '選擇時間', '選擇場地', '確認資料'];

  return (
    <div className="min-h-screen bg-blue-900 font-sans selection:bg-yellow-500 selection:text-blue-900">
      {siteHeader('booking')}

      <main className="max-w-lg mx-auto p-4 sm:p-6 pb-24">
        <div>
          <div className="text-center mb-8 mt-4">
            <h2 className="text-3xl font-extrabold text-white mb-2 tracking-wide drop-shadow-md">線上預約系統</h2>
            <p className="text-blue-300 text-sm">請依序完成預約步驟。</p>
          </div>

          <div className="flex justify-between mb-8 relative px-2">
            <div className="absolute top-4 left-6 right-6 h-0.5 bg-blue-800 -z-10"></div>
            <div className="absolute top-4 left-6 h-0.5 bg-yellow-500 transition-all duration-300 -z-10" style={{ width: `${((step - 1) / 3) * 100}%`, maxWidth: 'calc(100% - 3rem)' }}></div>
            {stepsTitle.map((s, i) => (
              <div key={i} className="flex flex-col items-center w-1/4">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shadow-md transition-colors duration-300 ${step > i + 1 || step === i + 1 ? 'bg-yellow-500 text-ink ring-4 ring-blue-900' : 'bg-blue-900 text-blue-400 border-2 border-blue-700'}`}>
                  {step > i + 1 ? <i className="fas fa-check text-[16px]"></i> : i + 1}
                </div>
                <span className={`text-xs mt-2 transition-colors duration-300 ${step === i + 1 ? 'text-yellow-400 font-bold' : 'text-blue-300'}`}>{s}</span>
              </div>
            ))}
          </div>
        </div>

        <div className={`bg-blue-950/60 rounded-3xl shadow-2xl border border-blue-800/60 backdrop-blur-sm p-6 sm:p-8 min-h-[350px]`}>

          {step === 1 && (
            <div className="space-y-6 animate-in fade-in zoom-in-95 duration-300">
              <div className="flex items-center justify-between border-b border-blue-800 pb-3">
                <h3 className="text-xl font-bold text-yellow-400 flex items-center"><i className="fas fa-calendar-alt mr-2 text-[22px]"></i> 選擇預約日期</h3>
              </div>
              <div className="bg-blue-900/50 p-4 rounded-xl border border-blue-800/50">
                <input type="date" min={todayString} max={maxDateString} value={bookingData.date} onChange={(e) => setBookingData({ ...bookingData, date: e.target.value, times: [], court: [] })} className="w-full bg-blue-950 border-2 border-blue-700 rounded-xl p-4 text-xl text-white font-medium focus:outline-none focus:border-yellow-400 cursor-pointer shadow-inner transition-colors hover:border-blue-500" />
              </div>
              <div className="bg-blue-900/30 rounded-lg p-3 border-l-4 border-yellow-500">
                <p className="text-sm text-blue-200 leading-relaxed">
                  <span className="text-yellow-400 font-bold">• 臨打預約開放今天起兩週內</span><br/>
                  • 周一到周五：9:00～22:00<br/>
                  • 週六、周日：7:00～22:00
                </p>
              </div>
              <button type="button" onClick={() => setView('schedule')} className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-blue-600 text-blue-100 font-bold hover:bg-blue-800 transition-colors">
                <i className="fas fa-calendar-alt text-[16px]"></i> 先看兩週場地狀況
              </button>

              {/* 首頁：暢打資訊與地址 */}
              <div className="bg-blue-900/40 rounded-xl border border-blue-700/50 p-4 space-y-3 text-sm text-blue-100">
                <div>
                  <h4 className="font-bold text-white flex items-center mb-1.5"><BadmintonIcon className="text-[16px] text-yellow-500 mr-2" /> 暢打資訊</h4>
                  <ul className="space-y-1 leading-relaxed">
                    <li>• 平日（週一～週五）：<b className="text-white">13:00～17:00</b></li>
                    <li>• 假日（週六、週日）：<b className="text-white">18:00～22:00</b></li>
                    <li>• 費用：學生 <b className="text-white">NT$130</b>、成人 <b className="text-white">NT$160</b></li>
                    <li>• <b className="text-white">暢打報名請至社群預約</b>（不開放本網站線上預約）</li>
                  </ul>
                  <a href={LINE_COMMUNITY_URL} target="_blank" rel="noopener" className="mt-3 w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-yellow-500 text-ink font-bold hover:bg-yellow-400 transition-colors shadow-md">
                    <i className="fas fa-comments text-[16px]"></i> 加入 LINE 社群報名暢打
                  </a>
                  <p className="text-xs text-blue-400 mt-1.5">暢打場地偶爾會因活動調整，當天狀況請看「場地狀況」中標示「暢打」的時段。</p>
                </div>
                <div className="border-t border-blue-800/60 pt-3">
                  <h4 className="font-bold text-white flex items-center mb-1.5"><i className="fas fa-location-dot text-yellow-500 mr-2 text-[16px]"></i> 球館地址</h4>
                  <a href={MAP_URL} target="_blank" rel="noopener" className="text-white underline underline-offset-2 hover:text-yellow-400 break-all">{SHOP_ADDRESS}</a>
                  <span className="text-xs text-blue-400 ml-2 whitespace-nowrap">（點地址開啟地圖）</span>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5 animate-in fade-in zoom-in-95 duration-300">
              <div className="flex items-center justify-between border-b border-blue-800 pb-3">
                <h3 className="text-xl font-bold text-yellow-400 flex items-center"><i className="fas fa-clock mr-2 text-[22px]"></i> 選擇時間段</h3>
                <span className="text-sm bg-blue-900 text-blue-300 px-2 py-1 rounded-md">{bookingData.date}</span>
              </div>
              <p className="text-sm font-medium text-yellow-400 text-center bg-yellow-500/10 py-2 rounded-lg border border-yellow-500/20">💡 選擇多個連續時段更方便安排～</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 max-h-[280px] overflow-y-auto pr-2 custom-scrollbar">
                {getAvailableTimes(bookingData.date).map(t => {
                  const fullyBooked = isTimeFullyBooked(t.value);
                  const disabled = t.isPast || fullyBooked;
                  const selected = bookingData.times.includes(t.value);
                  return (
                    <button key={t.value} disabled={disabled} onClick={() => toggleTime(t.value)} className={`relative py-3 px-1 rounded-xl border-2 text-sm font-medium transition-all ${disabled ? 'bg-blue-950 border-blue-900 text-blue-600 cursor-not-allowed' : selected ? 'bg-yellow-500 border-yellow-400 text-ink shadow-md' : 'bg-blue-900/60 border-blue-700 text-blue-100 hover:border-yellow-400 hover:text-yellow-400'}`}>
                      {t.label}
                      {fullyBooked && <span className="absolute inset-0 bg-blue-950/80 rounded-xl flex items-center justify-center text-xs font-bold text-red-400 border border-red-900/50 backdrop-blur-[1px]">時段已滿</span>}
                      {t.isPast && !fullyBooked && <span className="absolute inset-0 bg-blue-950/80 rounded-xl flex items-center justify-center text-xs font-bold text-blue-500 border border-blue-800 backdrop-blur-[1px]">已過去</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-6 animate-in fade-in zoom-in-95 duration-300">
              <div className="flex items-center justify-between border-b border-blue-800 pb-3">
                <h3 className="text-xl font-bold text-yellow-400 flex items-center"><i className="fas fa-map-marker-alt mr-2 text-[22px]"></i> 選擇場地</h3>
                <div className="text-right text-xs text-blue-300"><div>{bookingData.date}</div><div>已選 {bookingData.times.length} 個時段</div></div>
              </div>
              <div className="bg-blue-900/30 rounded-lg p-3 mb-4">
                <p className="text-sm text-blue-200">您可以 <span className="text-yellow-400 font-bold">點選多個場地</span>，被設定為暢打或已有人預約的場地將無法點選。</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                {[1, 2, 3, 4].map(court => {
                  const available = isCourtAvailable(court);
                  const selected = bookingData.court.includes(court.toString());

                  // 檢查這個場地是否因為暢打而被鎖
                  let blockedByOp = false;
                  for (const t of bookingData.times) {
                    if (isCourtBlockedByOpenPlay(bookingData.date, t, court.toString())) blockedByOp = true;
                  }

                  return (
                    <button key={court} disabled={!available} onClick={() => toggleCourt(court)} className={`relative overflow-hidden py-6 rounded-2xl border-2 text-lg font-bold transition-all duration-200 ${!available ? 'bg-blue-950 border-blue-900 text-blue-600 cursor-not-allowed opacity-80' : selected ? 'bg-yellow-500 border-yellow-400 text-ink shadow-[0_0_15px_rgba(234,179,8,0.3)] scale-[1.02]' : 'bg-blue-900/60 border-blue-700 text-white hover:border-yellow-500/50 hover:bg-blue-800'}`}>
                      第 {court} 場地
                      {selected && <i className="fas fa-check-circle absolute top-2 right-2 text-blue-900 text-[18px]"></i>}
                      {!available && (
                        <div className="absolute inset-0 bg-blue-950/80 flex flex-col items-center justify-center border-2 border-red-900/40 backdrop-blur-[2px]">
                          {blockedByOp ? (
                            <span className="text-sm font-bold bg-purple-900/80 text-purple-300 px-3 py-1 rounded-full border border-purple-700 flex items-center">
                              <BadmintonIcon className="text-[14px] mr-1" /> 暢打保留
                            </span>
                          ) : (
                            <span className="text-sm font-bold bg-red-950/80 text-red-400 px-3 py-1 rounded-full border border-red-800">已被預約</span>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5 animate-in fade-in zoom-in-95 duration-300">
              <h3 className="text-xl font-bold text-yellow-400 flex items-center border-b border-blue-800 pb-3"><i className="fas fa-user mr-2 text-[24px]"></i> 確認並填寫資料</h3>

              {/* === 動態計算訂金金額區塊 === */}
              <div className="bg-blue-900/40 p-4 rounded-xl border border-blue-700/50 shadow-inner mb-4">
                <h4 className="text-white font-semibold mb-3 flex items-center text-sm">
                  <i className="fas fa-money-bill-wave text-yellow-500 mr-2"></i> 匯款資訊
                </h4>
                <div className="text-sm text-blue-200 space-y-1.5">
                  <p>銀行代碼：<span className="text-white font-bold text-base ml-1">{shop.bankCode} ({shop.bankName})</span></p>
                  <p>轉入帳號：<span className="account-number text-yellow-400 font-bold tracking-widest text-lg ml-1 break-all">{shop.accountNumber}</span></p>
                  <div className="text-sm text-blue-100 mt-2 border-t border-blue-800/50 pt-2 bg-blue-950/50 p-3 rounded-lg border border-blue-800">
                    <div className="flex justify-between items-center">
                      <span>本次應付<strong className="font-bold text-white">訂金</strong>：</span>
                      <span className="text-xl font-bold text-red-400">NT$ {bookingData.court.length * bookingData.times.length * 100}</span>
                    </div>
                    <p className="text-xs text-blue-400 mt-1 text-right">
                      (計算方式：{bookingData.court.length} 場地 × {bookingData.times.length} 小時 × 100元)
                    </p>
                  </div>
                  <p className="text-xs text-red-400 mt-1">※ 請先完成匯款後，再填寫匯款帳號後五碼。</p>
                </div>
              </div>

              <div className="bg-blue-900/40 p-4 rounded-xl border border-blue-700/50 shadow-inner">
                <h4 className="text-white font-semibold mb-3 flex items-center text-sm"><span className="w-1.5 h-4 bg-yellow-500 rounded-full mr-2"></span> 預約明細</h4>
                <div className="grid grid-cols-2 gap-y-2 text-sm">
                  <div className="text-blue-300">日期：</div><div className="text-white font-medium text-right">{bookingData.date}</div>
                  <div className="text-blue-300">時段：</div><div className="text-white font-medium text-right">{bookingData.times.length} 小時</div>
                  <div className="text-blue-300">場地：</div><div className="text-white font-medium text-right">第 {bookingData.court.join(', ')} 場地</div>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="booking-name" className="block text-sm font-medium text-blue-200 mb-1.5">1. 預約人姓名 <span className="text-red-400">*</span></label>
                  <input id="booking-name" type="text" autoComplete="name" placeholder="請輸入姓名" value={bookingData.name} onChange={e => setBookingData({ ...bookingData, name: e.target.value })} className="w-full bg-blue-950 border-2 border-blue-700 rounded-xl p-3.5 text-white font-medium focus:outline-none focus:border-yellow-400 transition-colors placeholder-blue-500" />
                </div>
                <div>
                  <label htmlFor="booking-phone" className="block text-sm font-medium text-blue-200 mb-1.5">2. 手機號碼 <span className="text-red-400">*</span> <span className="text-blue-400 text-xs">(用來查詢預約與店家聯絡)</span></label>
                  <input id="booking-phone" type="tel" inputMode="numeric" autoComplete="tel" placeholder="09xxxxxxxx" value={bookingData.phone} onChange={e => setBookingData({ ...bookingData, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} className="w-full bg-blue-950 border-2 border-blue-700 rounded-xl p-3.5 text-white font-mono font-medium focus:outline-none focus:border-yellow-400 transition-colors placeholder-blue-500" />
                  {bookingData.phone && !isValidPhone(bookingData.phone) && <p className="text-red-400 text-xs mt-1.5">請輸入 09 開頭的 10 碼手機號碼</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-blue-200 mb-1.5">3. 匯款帳號後五碼 <span className="text-red-400">*</span></label>
                  <input id="transfer-code" type="text" inputMode="numeric" maxLength={5} placeholder="請輸入 5 位數字" value={bookingData.transferCode} onChange={e => setBookingData({ ...bookingData, transferCode: e.target.value.replace(/\D/g, '').slice(0, 5) })} className="w-full bg-blue-950 border-2 border-blue-700 rounded-xl p-3.5 text-xl text-white font-mono font-bold tracking-[0.5em] text-center focus:outline-none focus:border-yellow-400 transition-colors placeholder:text-base placeholder:tracking-normal placeholder:font-normal placeholder-blue-500" />
                  {bookingData.transferCode && !isValidTransferCode(bookingData.transferCode) && <p className="text-red-400 text-xs mt-1.5">請輸入完整 5 位數字</p>}
                </div>
                <div className="bg-blue-900/40 p-4 rounded-xl border border-blue-700/50 text-sm text-blue-100 space-y-2">
                  <p className="text-xs text-blue-300 leading-relaxed">重點提醒：預約成立後訂金不退還，無法到場請在開場前 24 小時以前來電改期；未改期也未到場，訂金不退、不補時。完整內容請看使用條款。</p>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="checkbox" checked={agreedTerms} onChange={e => setAgreedTerms(e.target.checked)} className="mt-0.5 w-5 h-5 accent-yellow-500 shrink-0" />
                    <span>我已閱讀並同意<button type="button" onClick={() => setShowTerms(true)} className="text-yellow-400 font-bold underline underline-offset-2 mx-1">《預約系統使用條款》</button></span>
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-between items-center mt-6">
          {step > 1 ? (
            <button onClick={() => setStep(step - 1)} className="flex items-center px-5 py-3 rounded-xl border border-blue-700 text-blue-300 font-medium hover:bg-blue-800 hover:text-white transition-colors">
              <i className="fas fa-chevron-left text-[20px] mr-1"></i> 上一步
            </button>
          ) : <div></div>}

          {step < 4 ? (
            <button onClick={() => setStep(step + 1)} disabled={!canProceed()} className="flex items-center px-6 py-3 rounded-xl bg-yellow-500 text-ink font-bold hover:bg-yellow-400 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg shadow-yellow-500/20">
              下一步 <i className="fas fa-chevron-right text-[20px] ml-1"></i>
            </button>
          ) : (
            <button onClick={handleSubmit} disabled={submitting || !agreedTerms || !bookingData.name.trim() || !isValidPhone(bookingData.phone) || !isValidTransferCode(bookingData.transferCode)} className="flex-1 ml-4 py-3 bg-yellow-500 text-ink font-bold rounded-xl text-lg hover:bg-yellow-400 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-yellow-500/30 flex items-center justify-center">
              {submitting ? '送出中…' : '送出預約表單'} <i className="fas fa-paper-plane ml-2 text-[18px]"></i>
            </button>
          )}
        </div>
      </main>
      {siteFooter}
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);
