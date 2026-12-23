const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === "production";
const RESTART_CODE = 42;
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const TRANSACTIONS_PATH = path.join(DATA_DIR, "transactions.json");
const MONTHLY_DIR = path.join(DATA_DIR, "monthly");
const SECRET_PATH = path.join(DATA_DIR, ".session_secret");
const RECEIPTS_DIR = path.join(DATA_DIR, "receipts");
const DATABASE_URL = process.env.DATABASE_URL || "";
const defaultData = () => ({ banks: [], accounts: [], cards: [], fixedExpenses: [], trips: [], currentBalances: {}, cardStats: {}, settings: {}, secrets: {} });
const COLLECTIONS = ["banks", "accounts", "cards", "fixedExpenses", "trips"];
const LISTS = { addresses: ["name"], sales: ["date", "receiverName", "address"], products: ["year", "name"], categories: ["name"] };
const FIELDS = {
    banks: ["name", "alias", "accountLast4", "relayExclude", "relayTarget", "fundTarget", "retainAmount", "fixedTransfers"],
    accounts: ["owner", "relation", "bank", "memo"],
    cards: ["company", "alias", "cardLast4", "bankId", "payDay"],
    fixedExpenses: ["name", "amount", "bankId", "description"],
    trips: ["name", "start", "end", "splitMode", "closed", "members", "items"],
    addresses: ["name", "phone", "zipcode", "address", "addressDetail", "memo"],
    sales: ["date", "senderName", "senderPhone", "receiverName", "receiverPhone", "zipcode", "address", "addressDetail", "category", "product", "qty", "price", "amount", "paid", "paidDate", "memo"],
    products: ["year", "category", "name", "price"],
    categories: ["name", "icon"],
};
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

const ensureDir = (dir) => fs.existsSync(dir) || fs.mkdirSync(dir, { recursive: true });
const parseJson = (raw) => JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
const isMonth = (m) => /^\d{4}-\d{2}$/.test(m);
const normalizeData = (data) => ({ ...defaultData(), ...data, monthly: undefined });

const fileStore = {
    async init() {
        ensureDir(MONTHLY_DIR);
        if (!fs.existsSync(DB_PATH)) return;
        const db = parseJson(fs.readFileSync(DB_PATH, "utf-8"));
        if (Array.isArray(db.monthly) && db.monthly.length) {
            for (const rec of db.monthly) if (rec && isMonth(rec.month)) fs.writeFileSync(this.monthlyFile(rec.month), JSON.stringify(rec, null, 4));
        }
        if ("monthly" in db) {
            delete db.monthly;
            await this.writeDB(db);
        }
    },
    secret() {
        if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
        ensureDir(DATA_DIR);
        if (fs.existsSync(SECRET_PATH)) return fs.readFileSync(SECRET_PATH, "utf-8").trim();
        const secret = crypto.randomBytes(32).toString("hex");
        fs.writeFileSync(SECRET_PATH, secret);
        return secret;
    },
    async readDB() {
        if (!fs.existsSync(DB_PATH)) {
            ensureDir(DATA_DIR);
            fs.writeFileSync(DB_PATH, JSON.stringify(defaultData(), null, 4));
        }
        return { ...defaultData(), ...parseJson(fs.readFileSync(DB_PATH, "utf-8")) };
    },
    async writeDB(data) {
        await this.writeList("db", data);
    },
    monthlyFile: (m) => path.join(MONTHLY_DIR, `${m}.json`),
    async readMonthly(m) {
        return isMonth(m) && fs.existsSync(this.monthlyFile(m)) ? parseJson(fs.readFileSync(this.monthlyFile(m), "utf-8")) : null;
    },
    async listMonthly() {
        ensureDir(MONTHLY_DIR);
        return fs
            .readdirSync(MONTHLY_DIR)
            .filter((f) => f.endsWith(".json"))
            .map((f) => parseJson(fs.readFileSync(path.join(MONTHLY_DIR, f), "utf-8")))
            .sort((a, b) => b.month.localeCompare(a.month));
    },
    async writeMonthly(rec) {
        ensureDir(MONTHLY_DIR);
        fs.writeFileSync(this.monthlyFile(rec.month), JSON.stringify(rec, null, 4));
    },
    async deleteMonthly(m) {
        if (isMonth(m) && fs.existsSync(this.monthlyFile(m))) fs.unlinkSync(this.monthlyFile(m));
    },
    async listTransactions(month) {
        if (!fs.existsSync(TRANSACTIONS_PATH)) return [];
        const all = parseJson(fs.readFileSync(TRANSACTIONS_PATH, "utf-8"));
        return (month ? all.filter((t) => String(t.at || "").startsWith(month)) : all).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    },
    async listTransactionsRange(from, to) {
        if (!fs.existsSync(TRANSACTIONS_PATH)) return [];
        const all = parseJson(fs.readFileSync(TRANSACTIONS_PATH, "utf-8"));
        return all
            .filter((t) => String(t.at || "") >= from && String(t.at || "") <= to + " 99:99")
            .sort((a, b) => String(b.at).localeCompare(String(a.at)));
    },
    async addTransaction(tx) {
        ensureDir(DATA_DIR);
        const all = fs.existsSync(TRANSACTIONS_PATH) ? parseJson(fs.readFileSync(TRANSACTIONS_PATH, "utf-8")) : [];
        all.push(tx);
        fs.writeFileSync(TRANSACTIONS_PATH, JSON.stringify(all, null, 4));
    },
    async getTransaction(id) {
        if (!fs.existsSync(TRANSACTIONS_PATH)) return null;
        return parseJson(fs.readFileSync(TRANSACTIONS_PATH, "utf-8")).find((t) => t.id === id) || null;
    },
    async deleteTransaction(id) {
        if (!fs.existsSync(TRANSACTIONS_PATH)) return null;
        const all = parseJson(fs.readFileSync(TRANSACTIONS_PATH, "utf-8"));
        fs.writeFileSync(TRANSACTIONS_PATH, JSON.stringify(all.filter((t) => t.id !== id), null, 4));
        return all.find((t) => t.id === id) || null;
    },
    async updateTransaction(id, patch) {
        if (!fs.existsSync(TRANSACTIONS_PATH)) return null;
        const all = parseJson(fs.readFileSync(TRANSACTIONS_PATH, "utf-8"));
        const tx = all.find((t) => t.id === id);
        if (!tx) return null;
        Object.assign(tx, patch);
        fs.writeFileSync(TRANSACTIONS_PATH, JSON.stringify(all, null, 4));
        return tx;
    },
    async clearTransactions() {
        ensureDir(DATA_DIR);
        fs.writeFileSync(TRANSACTIONS_PATH, "[]");
    },
    listFile: (name) => path.join(DATA_DIR, `${name}.json`),
    async readList(name) {
        return fs.existsSync(this.listFile(name)) ? parseJson(fs.readFileSync(this.listFile(name), "utf-8")) : [];
    },
    async writeList(name, list) {
        ensureDir(DATA_DIR);
        fs.writeFileSync(this.listFile(name), JSON.stringify(list, null, 4));
    },
    async putReceipt(id, data) {
        ensureDir(RECEIPTS_DIR);
        fs.writeFileSync(path.join(RECEIPTS_DIR, id), data);
    },
    async getReceipt(id) {
        const file = path.join(RECEIPTS_DIR, id);
        return fs.existsSync(file) ? fs.readFileSync(file) : null;
    },
    async deleteReceipts(ids) {
        ids.forEach((id) => fs.rmSync(path.join(RECEIPTS_DIR, id), { force: true }));
    },
};

const createPgStore = () => {
    const { Pool } = require("pg");
    const ssl = !/sslmode=disable/.test(DATABASE_URL);
    const pool = new Pool({ connectionString: DATABASE_URL, ssl });
    pool.on("error", (err) => console.error("DB 유휴 연결 끊김 (자동 재연결):", err.message));
    const q = (text, params) => pool.query(text, params);
    return {
        async init() {
            await q("CREATE TABLE IF NOT EXISTS kv (key text PRIMARY KEY, value jsonb NOT NULL)");
            await q("CREATE TABLE IF NOT EXISTS monthly (month text PRIMARY KEY, data jsonb NOT NULL)");
            await q("CREATE TABLE IF NOT EXISTS transactions (id text PRIMARY KEY, data jsonb NOT NULL)");
            await q("CREATE TABLE IF NOT EXISTS receipts (id text PRIMARY KEY, data bytea NOT NULL)");
            const seeded = await q("SELECT 1 FROM kv WHERE key='db'");
            if (!seeded.rows.length) {
                let seed = defaultData();
                if (fs.existsSync(DB_PATH)) seed = normalizeData(parseJson(fs.readFileSync(DB_PATH, "utf-8")));
                await q("INSERT INTO kv(key, value) VALUES('db', $1)", [JSON.stringify(seed)]);
            }
            const count = await q("SELECT count(*)::int AS n FROM monthly");
            if (count.rows[0].n === 0 && fs.existsSync(MONTHLY_DIR)) {
                for (const f of fs.readdirSync(MONTHLY_DIR).filter((x) => x.endsWith(".json"))) {
                    const rec = parseJson(fs.readFileSync(path.join(MONTHLY_DIR, f), "utf-8"));
                    if (rec && isMonth(rec.month)) await q("INSERT INTO monthly(month, data) VALUES($1, $2) ON CONFLICT (month) DO NOTHING", [rec.month, JSON.stringify(rec)]);
                }
            }
        },
        async secret() {
            if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
            const found = await q("SELECT value FROM kv WHERE key='session_secret'");
            if (found.rows.length) return found.rows[0].value;
            const secret = crypto.randomBytes(32).toString("hex");
            await q("INSERT INTO kv(key, value) VALUES('session_secret', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(secret)]);
            return (await q("SELECT value FROM kv WHERE key='session_secret'")).rows[0].value;
        },
        async readDB() {
            const { rows } = await q("SELECT value FROM kv WHERE key='db'");
            return rows.length ? { ...defaultData(), ...rows[0].value } : defaultData();
        },
        async writeDB(data) {
            await this.writeList("db", data);
        },
        async readMonthly(m) {
            if (!isMonth(m)) return null;
            const { rows } = await q("SELECT data FROM monthly WHERE month = $1", [m]);
            return rows.length ? rows[0].data : null;
        },
        async listMonthly() {
            const { rows } = await q("SELECT data FROM monthly ORDER BY month DESC");
            return rows.map((r) => r.data);
        },
        async writeMonthly(rec) {
            await q("INSERT INTO monthly(month, data) VALUES($1, $2) ON CONFLICT (month) DO UPDATE SET data = $2", [rec.month, JSON.stringify(rec)]);
        },
        async deleteMonthly(m) {
            if (isMonth(m)) await q("DELETE FROM monthly WHERE month = $1", [m]);
        },
        async listTransactions(month) {
            const { rows } = await q("SELECT data FROM transactions WHERE $1 = '' OR data->>'at' LIKE $1 || '%' ORDER BY data->>'at' DESC", [month || ""]);
            return rows.map((r) => r.data);
        },
        async listTransactionsRange(from, to) {
            const { rows } = await q("SELECT data FROM transactions WHERE data->>'at' >= $1 AND data->>'at' <= $2 ORDER BY data->>'at' DESC", [from, to + " 99:99"]);
            return rows.map((r) => r.data);
        },
        async addTransaction(tx) {
            await q("INSERT INTO transactions(id, data) VALUES($1, $2) ON CONFLICT (id) DO NOTHING", [tx.id, JSON.stringify(tx)]);
        },
        async getTransaction(id) {
            const { rows } = await q("SELECT data FROM transactions WHERE id = $1", [id]);
            return rows[0]?.data || null;
        },
        async deleteTransaction(id) {
            const { rows } = await q("DELETE FROM transactions WHERE id = $1 RETURNING data", [id]);
            return rows[0]?.data || null;
        },
        async updateTransaction(id, patch) {
            const { rows } = await q("UPDATE transactions SET data = data || $2::jsonb WHERE id = $1 RETURNING data", [id, JSON.stringify(patch)]);
            return rows[0]?.data || null;
        },
        async clearTransactions() {
            await q("DELETE FROM transactions");
        },
        async readList(name) {
            const { rows } = await q("SELECT value FROM kv WHERE key = $1", [name]);
            return rows[0]?.value || [];
        },
        async writeList(name, list) {
            await q("INSERT INTO kv(key, value) VALUES($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", [name, JSON.stringify(list)]);
        },
        async putReceipt(id, data) {
            await q("INSERT INTO receipts(id, data) VALUES($1, $2)", [id, data]);
        },
        async getReceipt(id) {
            const { rows } = await q("SELECT data FROM receipts WHERE id = $1", [id]);
            return rows[0]?.data || null;
        },
        async deleteReceipts(ids) {
            if (ids.length) await q("DELETE FROM receipts WHERE id = ANY($1)", [ids]);
        },
    };
};

const store = DATABASE_URL ? createPgStore() : fileStore;
let SESSION_SECRET = "";
let adminPassword = process.env.ADMIN_PASSWORD || "";
if (!adminPassword && !IS_PROD) {
    adminPassword = "moneybook";
    console.warn("⚠ ADMIN_PASSWORD 미설정 — 개발용 기본 비밀번호 'moneybook' 사용 중 (배포 시 반드시 환경변수로 설정)");
}
let ingestKey = process.env.INGEST_KEY || "";
if (!ingestKey && !IS_PROD) {
    ingestKey = "moneybook-ingest";
    console.warn("⚠ INGEST_KEY 미설정 — 개발용 기본 키 'moneybook-ingest' 사용 중 (배포 시 반드시 환경변수로 설정)");
}
let dataKey = process.env.DATA_KEY || "";
if (!dataKey && !IS_PROD) {
    dataKey = "moneybook-dev-datakey";
    console.warn("⚠ DATA_KEY 미설정 — 개발용 기본 키 사용 중 (보안 정보 저장 기능을 쓰려면 배포 시 환경변수로 설정)");
}
const encKey = () => crypto.createHash("sha256").update(dataKey).digest();
const encryptText = (plain) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", encKey(), iv);
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return [iv, c.getAuthTag(), ct].map((b) => b.toString("base64")).join(".");
};
const decryptText = (blob) => {
    const [iv, tag, ct] = blob.split(".").map((s) => Buffer.from(s, "base64"));
    const d = crypto.createDecipheriv("aes-256-gcm", encKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
};
const tail4 = (v) => String(v).replace(/\D/g, "").slice(-4);
const LAST4_OF = { accountNo: "accountLast4", cardNo: "cardLast4" };
const SECRET_OF = { accounts: "accountNo" };
const storeSecret = (db, id, fields, hint = "") => {
    db.secrets[id] = { data: encryptText(JSON.stringify(fields)), hint: String(hint) };
    const owner = COLLECTIONS.flatMap((c) => db[c]).find((x) => x.id === id);
    for (const [k, last4] of Object.entries(LAST4_OF)) if (owner && fields[k]) owner[last4] = tail4(fields[k]);
};

const APPLEBOOK_URL = (process.env.APPLEBOOK_URL || "https://apple.deulechon-love.workers.dev").replace(/\/+$/, "");
const APPLEBOOK_SYNC_KEY = (process.env.APPLEBOOK_SYNC_KEY || "").trim();
const pushApplebook = async (payload) => {
    if (!APPLEBOOK_SYNC_KEY) return undefined;
    try {
        const r = await fetch(`${APPLEBOOK_URL}/api/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${APPLEBOOK_SYNC_KEY}` },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(8000),
        });
        const data = await r.json().catch(() => ({}));
        return r.ok ? data : { error: data.error || `들에촌愛 응답 오류 ${r.status}` };
    } catch (e) {
        return { error: e.name === "TimeoutError" ? "들에촌愛 응답이 늦습니다" : "들에촌愛에 연결하지 못했습니다" };
    }
};

const DEFAULT_CATEGORIES = [
    { id: "apple", name: "사과", icon: "🍎" },
    { id: "juice", name: "사과즙", icon: "🧃" },
    { id: "etc", name: "기타", icon: "📦" },
];
const readCategories = async () => {
    const list = await store.readList("categories");
    return list.length ? list : DEFAULT_CATEGORIES;
};
const categoryInUse = async (id) => (await Promise.all(["sales", "products"].map((n) => store.readList(n)))).flat().some((x) => x.category === id);
const APPLEBOOK_KEYS = {
    sales: { put: "sales", del: "deleted" },
    categories: { put: "categories", del: "deletedCategories" },
    products: { put: "products", del: "deletedProducts" },
    addresses: { put: "contacts" },
};
const genId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const isReceiptId = (v) => /^[a-z0-9]{8,20}$/.test(v);
const receiptIdsOf = (trip) => (trip?.items || []).flatMap((i) => i.receipts || []);
const dropReceipts = (before, after) => store.deleteReceipts(receiptIdsOf(before).filter((r) => !receiptIdsOf(after).includes(r)));

const digitsOf = (v) => String(v || "").replace(/\D/g, "");

const formatPhone = (v) => {
    const m = digitsOf(v).match(/^(02|050\d|0\d{2})(\d{3,4})(\d{4})$/);
    return m ? m.slice(1).join("-") : v;
};

const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : "");

const upsertContact = (contacts, { name, phone = "", ...fields }) => {
    const digits = digitsOf(phone);
    const found = contacts.find((c) => (digits ? digitsOf(c.phone) === digits : c.name === name));
    if (!found) {
        contacts.push({ id: genId(), name, phone, ...fields });
        return "added";
    }
    const movedAddress = fields.address && fields.address !== found.address;
    const changed = Object.entries(fields).filter(([k, v]) => (v || (movedAddress && ["zipcode", "addressDetail"].includes(k))) && (found[k] || "") !== (v || ""));
    changed.forEach(([k, v]) => (found[k] = v));
    return changed.length ? "updated" : "same";
};

const syncSaleContacts = async (prev, body, sale) => {
    const touched = (keys) => keys.some((k) => k in body && (body[k] ?? "") !== (prev[k] ?? ""));
    const people = [
        touched(["receiverName", "receiverPhone", "zipcode", "address"]) && { name: sale.receiverName, phone: sale.receiverPhone, zipcode: sale.zipcode, address: sale.address, addressDetail: sale.addressDetail },
        touched(["senderName", "senderPhone"]) && sale.senderName && { name: sale.senderName, phone: sale.senderPhone },
    ].filter(Boolean);
    if (!people.length) return null;
    const contacts = await store.readList("addresses");
    return people.map((p) => upsertContact(contacts, p)).some((r) => r !== "same") ? contacts : null;
};

const send = (res, status, data) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
};

const readRawBody = (req) =>
    (req.rawBody ??= new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
        req.on("close", () => reject(new Error("요청이 중단되었습니다")));
    }));

let writeQueue = Promise.resolve();
const serialize = (task) => (writeQueue = writeQueue.catch(() => {}).then(task));

const readBody = async (req) => {
    try {
        const raw = await readRawBody(req);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
};

const LIST_TEXT = {
    date: (v) => day(v) || kstNow().slice(0, 10),
    paidDate: day,
    year: (v) => (/^\d{4}$/.test(v) ? v : ""),
    category: (v) => (/^[a-z0-9]{1,20}$/.test(v) ? v : "apple"),
};

const normalize = (collection, body) => {
    const data = FIELDS[collection].reduce((o, k) => (k in body ? { ...o, [k]: body[k] } : o), {});
    if (collection === "banks") {
        if (data.accountLast4 != null) data.accountLast4 = tail4(data.accountLast4);
        if ("relayExclude" in data) data.relayExclude = !!data.relayExclude;
        for (const k of ["relayTarget", "fundTarget"]) if (k in data) data[k] = String(data[k] || "");
        if ("retainAmount" in data) data.retainAmount = Number(data.retainAmount) || 0;
        if ("fixedTransfers" in data)
            data.fixedTransfers = (Array.isArray(data.fixedTransfers) ? data.fixedTransfers : [])
                .map((t) => ({ bankId: String(t?.bankId || ""), amount: Number(t?.amount) || 0 }))
                .filter((t) => t.bankId && t.amount > 0);
    }
    if (collection === "cards") {
        if (data.cardLast4 != null) data.cardLast4 = tail4(data.cardLast4);
        if ("payDay" in data) {
            const d = Number(data.payDay) || 0;
            data.payDay = d >= 1 && d <= 31 ? d : null;
        }
    }
    if (collection === "fixedExpenses" && data.amount != null) data.amount = Number(data.amount) || 0;
    if (collection === "trips") {
        const list = (v) => (Array.isArray(v) ? v : []);
        if ("name" in data) data.name = String(data.name || "").trim();
        if ("start" in data) data.start = day(data.start);
        if ("end" in data) data.end = day(data.end);
        if ("splitMode" in data) data.splitMode = data.splitMode === "head" ? "head" : "team";
        if ("closed" in data) data.closed = !!data.closed;
        if ("members" in data)
            data.members = list(data.members)
                .map((m) => ({ id: String(m?.id || genId()), name: String(m?.name || "").trim(), heads: Math.max(1, Math.round(Number(m?.heads)) || 1), me: !!m?.me }))
                .filter((m) => m.name);
        if ("items" in data)
            data.items = list(data.items)
                .map((i) => ({
                    id: String(i?.id || genId()),
                    txId: String(i?.txId || ""),
                    at: day(i?.at),
                    title: String(i?.title || "").trim(),
                    amount: Math.round(Number(i?.amount)) || 0,
                    payerId: String(i?.payerId || ""),
                    shareIds: list(i?.shareIds).map(String),
                    memo: String(i?.memo || ""),
                    receipts: list(i?.receipts).map(String).filter(isReceiptId),
                }))
                .filter((i) => i.title && i.amount);
    }
    if (collection in LISTS)
        for (const k in data) {
            if (k === "paid") data.paid = !!data.paid;
            else if (["qty", "amount", "price"].includes(k)) data[k] = Math.max(0, Math.round(Number(data[k])) || 0);
            else {
                const v = String(data[k] ?? "").trim();
                data[k] = (LIST_TEXT[k] || (/phone$/i.test(k) ? formatPhone : String))(v);
            }
        }
    if (data.paid === false) data.paidDate = "";
    return data;
};

const publicTrip = ({ name, start, end, splitMode, closed, members, items }) => ({ name, start, end, splitMode, closed, members, items: items.map(({ txId, ...item }) => item) });

const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
const sign = (value) => `${value}.${crypto.createHmac("sha256", SESSION_SECRET).update(value).digest("base64url")}`;
const issueToken = () => sign(String(Date.now() + SESSION_TTL));
const validToken = (signed) => {
    if (!signed || !signed.includes(".")) return false;
    const value = signed.slice(0, signed.lastIndexOf("."));
    try {
        const expected = sign(value);
        if (signed.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signed), Buffer.from(expected))) return false;
    } catch {
        return false;
    }
    return Number(value) > Date.now();
};
const getCookie = (req, name) => {
    const found = (req.headers.cookie || "").split(";").map((s) => s.trim()).find((s) => s.startsWith(`${name}=`));
    return found ? decodeURIComponent(found.slice(name.length + 1)) : null;
};
const isAuthed = (req) => validToken(getCookie(req, "session"));
const sessionCookie = (token) => {
    const parts = [`session=${token}`, "HttpOnly", "Path=/", "SameSite=Lax", `Max-Age=${SESSION_TTL / 1000}`];
    if (IS_PROD) parts.push("Secure");
    return parts.join("; ");
};
const safeEqual = (a, b) => {
    const ab = Buffer.from(String(a)), bb = Buffer.from(String(b));
    return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
};

const git = (args) =>
    new Promise((resolve) => {
        execFile("git", args, { cwd: __dirname, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
            resolve({ ok: !err, out: `${stdout || ""}${stderr || ""}`.trim() });
        });
    });

const systemInfo = async () => {
    const status = await git(["status", "--porcelain"]);
    return {
        node: process.version,
        branch: (await git(["rev-parse", "--abbrev-ref", "HEAD"])).out || "(git 아님)",
        lastCommit: (await git(["log", "-1", "--pretty=%h  %s  (%cr)"])).out || "(커밋 없음)",
        changes: status.out ? status.out.split("\n").filter(Boolean).length : 0,
        storage: DATABASE_URL ? "postgres" : "file",
        production: IS_PROD,
    };
};

const deploy = async (message) => {
    const msg = (message && message.trim()) || `update ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
    let log = "";
    const run = async (args) => {
        const r = await git(args);
        log += `$ git ${args.join(" ")}\n${r.out || "(출력 없음)"}\n\n`;
        return r;
    };
    await run(["add", "-A"]);
    const commit = await run(["commit", "-m", msg]);
    if (!commit.ok && !/nothing to commit/i.test(commit.out)) return { ok: false, log };
    const push = await run(["push"]);
    return { ok: push.ok, log };
};

const AD_RE = /복권|응모|추첨|이벤트|쿠폰|광고|캐시백|걸음|혜택|당첨|받아가|받아보|받아요|누르면|사라져요|확인해|모아보|보상|포인트|출석|퀴즈|무료|가입|추천|알아보|무이자|증권|브리핑|최저가|전망|동향/;
const TX_RE = /입금|출금|이체|송금|결제|승인|충전|인출|납부|환불|취소|예정|내일|보냈|받았|냈어|냈습|갚|나갔|나갈|빠져|썼어/;
const MONEY_RE = /\d{1,3}(?:,\d{3})+|[1-9]\d*\s*원/;
const hasTxWord = (t) => TX_RE.test(t.replace(/대출/g, ""));
const looksLikeTx = (t) => hasTxWord(t) && MONEY_RE.test(t);
const AUTOPAY_RE = /자동납부/;
const parseNum = (s) => Number(String(s).replace(/,/g, "")) || 0;
const pad2 = (n) => String(n).padStart(2, "0");
const kstNow = () => {
    const d = new Date(Date.now() + 9 * 3600 * 1000);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
};

const parseSms = (sender, text, db) => {
    const t = text.replace(/\[Web발신\]/g, "").trim();
    const balM = t.match(/잔액\s*([\d,]+)/);
    const balance = balM ? parseNum(balM[1]) : null;
    const cumM = t.match(/누적(?:이용금액)?\s*([\d,]+)/);
    const cumulative = cumM ? parseNum(cumM[1]) : null;
    const noBal = t.replace(/잔액\s*[\d,]+\s*원?/g, "").replace(/누적(?:이용금액)?\s*[\d,]+\s*원?/g, "");

    let kind = null, amount = null, weak = false, fxAmount = null, currency = null, m;
    if ((m = noBal.match(/(자동출금|출금액|입금액|출금|입금|결제|승인)\s*([\d,]+)\s*원/))) {
        amount = parseNum(m[2]);
        kind = /입금/.test(m[1]) ? "입금" : "출금";
    } else if ((m = noBal.match(/(입금|출금)(?:금액\s*:)?\s+([\d,]+)/))) {
        amount = parseNum(m[2]);
        kind = m[1] === "입금" ? "입금" : "출금";
    } else if ((m = noBal.match(/([\d,]+)\s*원/)) && parseNum(m[1]) && hasTxWord(noBal)) {
        amount = parseNum(m[1]);
        kind = /입금|충전/.test(noBal) ? "입금" : "출금";
        weak = true;
    }
    if (amount === null && /해외|승인|결제/.test(noBal) && (m = noBal.match(/(USD|JPY|EUR|CNY|GBP|HKD|SGD|THB|VND|TWD|AUD|CAD|IDR|PHP|MYR|NZD|CHF)\s?([\d,]+(?:\.\d{1,2})?)/))) {
        currency = m[1];
        fxAmount = Number(m[2].replace(/,/g, "")) || 0;
        if (/취소/.test(t)) fxAmount = -fxAmount;
        kind = "해외";
    }
    const ad = AD_RE.test(sender + " " + t);
    if (amount === null && kind !== "해외" && (ad || !looksLikeTx(t))) return null;
    if (weak && ad) return null;
    if (amount === null && /누적이용금액/.test(t)) return null;
    if (amount === null && /인증\s?번호|인증\s?코드|본인\s?확인|OTP/i.test(t)) return null;
    if (amount !== null && /예정|내일/.test(noBal)) kind = "안내";
    if (amount !== null && balance === null && /결제대금/.test(noBal) && /출금되/.test(noBal)) kind = "안내";
    if (amount !== null && kind !== "안내" && /취소/.test(t)) amount = -amount;
    if (kind === "출금" && balance === null && /승인/.test(noBal)) kind = "카드";

    let title = "";
    const paren = t.match(/자동출금\s*[\d,]+\s*원\(([^)]+)\)/);
    if (paren) title = paren[1];
    if (!title && kind === "해외") {
        const mm = t.match(/\d{2}:\d{2}(.+)$/m);
        if (mm) title = mm[1].replace(/해외|승인|취소/g, "").replace(/\/+/g, " ").replace(/\s{2,}/g, " ").trim();
    }
    if (!title) {
        title =
            t
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(
                    (l) =>
                        l &&
                        !/잔액/.test(l) &&
                        !/\d{2}\/\d{2}/.test(l) &&
                        !/^[\d\-*,.\s원:]+$/.test(l) &&
                        !/^(자동출금|출금액|입금액|출금|입금|결제|승인)/.test(l)
                )
                .pop() || "";
    }
    const inflow = kind === "입금";
    if (title.includes(">")) kind = "이체";

    const now = new Date(Date.now() + 9 * 3600 * 1000);
    const dm = t.match(/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})/);
    const at = dm
        ? `${now.getUTCFullYear()}-${dm[1]}-${dm[2]} ${dm[3]}:${dm[4]}`
        : `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(now.getUTCDate())} ${pad2(now.getUTCHours())}:${pad2(now.getUTCMinutes())}`;

    let bankId = null;
    for (const acct of t.match(/[\d*][\d*\-]{5,}[\d*]/g) || []) {
        const l4 = acct.replace(/\D/g, "").slice(-4);
        const hit = db.banks.find((b) => b.accountLast4 && b.accountLast4 === l4);
        if (hit) {
            bankId = hit.id;
            break;
        }
    }
    if (!bankId) {
        const bankIn = (hay) =>
            db.banks.find((b) => [b.name, b.name?.replace(/은행/g, ""), b.alias].filter((n) => n && n.length >= 2).some((n) => hay.includes(n)));
        const own = t.match(/내\s*(\S+)\s*통장/);
        const hit = (own && bankIn(own[1])) || bankIn(sender) || bankIn(sender + " " + t);
        if (hit) bankId = hit.id;
    }
    const bankObj = db.banks.find((b) => b.id === bankId);
    const tailM = t.match(/통장\((\d{3,4})\)/);
    if (bankObj?.accountLast4 && tailM && tailM[1] !== bankObj.accountLast4) return null;

    const card = db.cards.find((c) =>
        [c.company, c.alias]
            .filter(Boolean)
            .some((n) => (sender + " " + t).includes(n) || ((kind === "카드" || kind === "해외") && n.length >= 2 && t.includes(n.slice(0, 2))))
    );
    if (!bankId && !card) return null;
    if (kind === "출금" && balance === null && card && /결제/.test(noBal)) kind = "카드";
    if ((kind === "카드" || kind === "해외") && card?.bankId) bankId = card.bankId;

    return {
        kind: amount === null && kind !== "해외" ? "미분류" : kind,
        amount,
        fxAmount,
        currency,
        title: title || sender,
        bankId,
        cardId: card?.id || null,
        balance,
        cumulative,
        inflow,
        at,
        status: amount === null && kind !== "해외" ? "pending" : "ok",
    };
};

const bearerToken = (req) => {
    const h = req.headers.authorization || "";
    return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
};

const ingestAuthed = (req) => !!ingestKey && safeEqual(bearerToken(req), ingestKey);

const BALANCE_KINDS = ["입금", "출금", "이체"];
const signedAmount = (tx) => (tx.inflow ? tx.amount : -tx.amount);
const estimateBase = (cur) => cur.base ?? cur.at;
const laterAt = (a, b) => (String(a) > String(b) ? a : b);

const applyBalance = (db, tx, force = false) => {
    tx.undoBalance = null;
    if (!tx.bankId || tx.status !== "ok") return "";
    db.currentBalances = db.currentBalances || {};
    const cur = db.currentBalances[tx.bankId];
    if (tx.balance != null) {
        const chained = cur && tx.balance === cur.amount + signedAmount(tx);
        const newer = !cur || String(tx.at) > String(cur.at) || (String(tx.at) === String(cur.at) && (chained || cur.est)) || (force && cur.est);
        if (!newer) return "older";
        if (tx.manual) tx.undoBalance = { prev: cur ?? null };
        db.currentBalances[tx.bankId] = { amount: tx.balance, at: cur ? laterAt(cur.at, tx.at) : tx.at };
        return "applied";
    }
    if (tx.amount == null || !BALANCE_KINDS.includes(tx.kind)) return "";
    if (!cur) return "noCurrent";
    if (String(tx.at) < String(estimateBase(cur))) return cur.est ? "beforeEstimate" : "older";
    tx.undoBalance = { delta: signedAmount(tx) };
    db.currentBalances[tx.bankId] = { amount: cur.amount + tx.undoBalance.delta, at: laterAt(cur.at, tx.at), est: true, base: estimateBase(cur) };
    return "applied";
};

const legacyManualUndo = (tx) => (tx.manual && tx.balance == null && BALANCE_KINDS.includes(tx.kind) ? { delta: signedAmount(tx) } : null);

const revertBalance = (db, tx) => {
    const cur = db.currentBalances?.[tx.bankId];
    const undo = "undoBalance" in tx ? tx.undoBalance : legacyManualUndo(tx);
    if (!cur || !undo) return false;
    if ("delta" in undo) {
        if (!cur.est || String(tx.at) < String(estimateBase(cur))) return false;
        cur.amount -= undo.delta;
        return true;
    }
    if (cur.est || cur.at !== tx.at || cur.amount !== tx.balance) return false;
    if (undo.prev) db.currentBalances[tx.bankId] = undo.prev;
    else delete db.currentBalances[tx.bankId];
    return true;
};

const manualTxFields = (b, db) => {
    const amount = Math.round(Number(b.amount)) || 0;
    const balance = b.kind === "카드" || b.balance == null ? null : Math.round(Number(b.balance));
    const cardObj = b.kind === "카드" ? db.cards.find((c) => c.id === b.cardId) : null;
    const bankId = cardObj ? cardObj.bankId || null : db.banks.find((x) => x.id === b.bankId)?.id || null;
    const valid = ["입금", "출금", "카드"].includes(b.kind) && amount > 0 && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(b.at)) && !Number.isNaN(balance) && (cardObj || bankId);
    if (!valid) return null;
    return { kind: b.kind, amount, title: String(b.title || "").trim() || b.kind, bankId, cardId: cardObj?.id || null, balance, inflow: b.kind === "입금", at: b.at, status: "ok", manual: true };
};

const MANUAL_TX_ERROR = "일시·구분·은행(카드)·금액을 확인하세요";

const msAt = (at) => Date.parse(String(at).replace(" ", "T"));
const byAt = (a, b) => String(a.at).localeCompare(String(b.at));

const matchStatement = (rows, existing) => {
    const used = new Set();
    return rows.map((row) => {
        const match = existing
            .filter((t) => !used.has(t.id) && t.amount === row.amount && !!t.inflow === row.inflow && day(t.at) === day(row.at))
            .sort((x, y) => Math.abs(msAt(x.at) - msAt(row.at)) - Math.abs(msAt(y.at) - msAt(row.at)))[0];
        if (match) used.add(match.id);
        return { row, match };
    });
};

const settleStatementBalance = (db, last, later) => {
    db.currentBalances = db.currentBalances || {};
    const cur = db.currentBalances[last.bankId];
    const realAt = cur && (cur.est ? cur.base : cur.at);
    if ((realAt && String(realAt) > String(last.at)) || later.some((t) => t.balance != null)) return "older";
    db.currentBalances[last.bankId] = { amount: last.balance, at: last.at };
    [...later].sort(byAt).forEach((t) => applyBalance(db, t));
    const next = db.currentBalances[last.bankId];
    if (!cur || cur.amount !== next.amount || cur.at !== next.at || !cur.est !== !next.est) return "applied";
    db.currentBalances[last.bankId] = cur;
    return "same";
};

const handleIngest = async (req, res) => {
    if (req.method !== "POST") return send(res, 405, { error: "POST 전용" });
    if (!ingestKey) return send(res, 503, { error: "INGEST_KEY가 설정되지 않았습니다" });
    const raw = await readRawBody(req);
    const lines = raw.split(/\r?\n/);
    let sender = "", text = raw, keyOk = ingestAuthed(req);
    if (lines[0] && lines[0].includes("|")) {
        const [key, , from = ""] = lines[0].split("|");
        sender = from.trim();
        text = lines.slice(1).join("\n");
        if (!keyOk) keyOk = safeEqual(key.trim(), ingestKey);
    }
    if (!keyOk) return send(res, 401, { error: "인증 실패" });
    const seenLines = new Set();
    text = text
        .split(/\r?\n/)
        .filter((l) => {
            const k = l.trim();
            if (!k) return false;
            if (seenLines.has(k)) return false;
            seenLines.add(k);
            return true;
        })
        .join("\n");
    if (!text.trim()) return send(res, 400, { error: "본문이 없습니다" });
    const db = await store.readDB();
    const parsed = parseSms(sender, text, db);
    if (!parsed) return send(res, 200, { ok: true, dropped: true });
    const tx = { id: genId(), sender, raw: text.trim(), category: "", ...parsed };
    let dedupForce = false;
    let skipStore = false;
    if (tx.status === "ok" && (tx.amount != null || tx.kind === "해외") && ["입금", "출금", "카드", "해외"].includes(tx.kind)) {
        const shift = (min) => {
            const d = new Date(tx.at.replace(" ", "T") + ":00Z");
            d.setUTCMinutes(d.getUTCMinutes() + min);
            return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
        };
        const autoPay = !!tx.cardId && AUTOPAY_RE.test(tx.raw);
        const from = shift(-3);
        const lastDay = await store.listTransactionsRange(autoPay ? shift(-1440) : from, shift(3));
        const recent = lastDay.filter((o) => String(o.at) >= from);
        if (tx.kind === "카드" || tx.kind === "해외") {
            const same = (o) => o.kind === tx.kind && (tx.kind === "해외" ? o.currency === tx.currency && o.fxAmount === tx.fxAmount : o.amount === tx.amount);
            skipStore =
                recent.some((o) => same(o) && (o.cardId === tx.cardId || o.bankId === tx.bankId)) ||
                (autoPay && lastDay.some((o) => same(o) && o.cardId === tx.cardId && AUTOPAY_RE.test(o.raw)));
        } else if (tx.bankId) {
            if (tx.balance != null && recent.some((o) => o.raw === tx.raw)) return send(res, 200, { ok: true, dedup: true });
            const dup = recent.find((o) => o.bankId === tx.bankId && o.kind === tx.kind && o.amount === tx.amount && (o.balance == null) !== (tx.balance == null));
            if (dup) {
                if (tx.balance == null) return send(res, 200, { ok: true, dedup: true });
                tx.id = dup.id;
                dedupForce = true;
            }
        }
    }
    let dirty = applyBalance(db, tx, dedupForce) === "applied";
    if (dedupForce) await store.updateTransaction(tx.id, tx);
    else if (!skipStore) await store.addTransaction(tx);
    if (tx.cardId && tx.status === "ok") {
        db.cardStats = db.cardStats || {};
        const s = (db.cardStats[tx.cardId] = db.cardStats[tx.cardId] || {});
        if (tx.cumulative != null && (!s.cumulative || String(tx.at) >= String(s.cumulative.at))) {
            s.cumulative = { amount: tx.cumulative, at: tx.at };
            dirty = true;
        }
        if (tx.kind === "안내" && /결제예정/.test(tx.raw) && tx.amount != null && (!s.upcoming || String(tx.at) >= String(s.upcoming.at))) {
            s.upcoming = { amount: tx.amount, at: tx.at };
            dirty = true;
        }
    }
    if (dirty) await store.writeDB(db);
    send(res, 200, { ok: true, ...(skipStore ? { dedup: true } : {}), alert: tx.status === "pending", transaction: tx });
};

const handleAuth = async (req, res, action) => {
    if (action === "login" && req.method === "POST") {
        const { password } = await readBody(req);
        if (!adminPassword) return send(res, 500, { error: "서버에 ADMIN_PASSWORD가 설정되지 않았습니다" });
        if (typeof password !== "string" || !safeEqual(password, adminPassword)) return send(res, 401, { error: "비밀번호가 올바르지 않습니다" });
        res.setHeader("Set-Cookie", sessionCookie(issueToken()));
        return send(res, 200, { ok: true });
    }
    if (action === "logout" && req.method === "POST") {
        res.setHeader("Set-Cookie", "session=; HttpOnly; Path=/; Max-Age=0");
        return send(res, 200, { ok: true });
    }
    send(res, 404, { error: "잘못된 요청" });
};

const handleSystem = async (req, res, action) => {
    if (action === "info" && req.method === "GET") return send(res, 200, await systemInfo());
    if (action === "deploy" && req.method === "POST") {
        const { message } = await readBody(req);
        return send(res, 200, await deploy(message));
    }
    if (action === "restart" && req.method === "POST") {
        send(res, 200, { ok: true });
        return setTimeout(() => process.exit(RESTART_CODE), 200);
    }
    send(res, 404, { error: "잘못된 요청" });
};

const sendReceipt = async (res, id) => {
    const data = await store.getReceipt(id);
    if (!data) return send(res, 404, { error: "이미지를 찾을 수 없습니다" });
    res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" });
    res.end(data);
};

const handleShare = async (req, res, [token, sub, receiptId]) => {
    const trip = token && (await store.readDB()).trips.find((t) => t.shareToken && safeEqual(t.shareToken, token));
    if (req.method !== "GET" || !trip) return send(res, 404, { error: "공유가 중지되었거나 없는 링크입니다" });
    if (sub === "receipts") return receiptIdsOf(trip).includes(receiptId) ? sendReceipt(res, receiptId) : send(res, 404, { error: "이미지를 찾을 수 없습니다" });
    send(res, 200, publicTrip(trip));
};

const handleApi = async (req, res, parts) => {
    const [, collection, id] = parts;
    const method = req.method;

    if (collection === "data" && method === "GET") {
        const db = await store.readDB();
        const secretMeta = {};
        Object.entries(db.secrets || {}).forEach(([k, v]) => (secretMeta[k] = { hint: v.hint || "", has: true }));
        return send(res, 200, { ...db, secrets: secretMeta });
    }

    if (collection === "secrets" && id) {
        if (!dataKey) return send(res, 503, { error: "DATA_KEY가 설정되지 않았습니다" });
        const db = await store.readDB();
        if (method === "POST" && parts[3] === "reveal") {
            const s = db.secrets?.[id];
            if (!s) return send(res, 404, { error: "저장된 보안 정보가 없습니다" });
            try {
                return send(res, 200, { fields: JSON.parse(decryptText(s.data)), hint: s.hint || "" });
            } catch {
                return send(res, 500, { error: "복호화 실패 — DATA_KEY가 변경되었는지 확인하세요" });
            }
        }
        if (method === "PUT") {
            const body = await readBody(req);
            const { hint = "", ...fields } = body;
            db.secrets = db.secrets || {};
            storeSecret(db, id, fields, hint);
            await store.writeDB(db);
            return send(res, 200, { ok: true });
        }
        if (method === "DELETE") {
            if (db.secrets) delete db.secrets[id];
            await store.writeDB(db);
            return send(res, 200, { ok: true });
        }
    }

    if (collection === "settings" && method === "PUT") {
        const body = await readBody(req);
        const db = await store.readDB();
        db.settings = db.settings || {};
        const d = Number(body.cycleStartDay);
        if (d >= 1 && d <= 28) db.settings.cycleStartDay = d;
        await store.writeDB(db);
        return send(res, 200, db.settings);
    }

    if (collection === "transactions") {
        if (method === "GET") {
            const p = new URL(req.url, "http://localhost").searchParams;
            const from = p.get("from"), to = p.get("to");
            if (from && to) return send(res, 200, await store.listTransactionsRange(from, to));
            return send(res, 200, await store.listTransactions(p.get("month") || ""));
        }
        if (method === "POST" && id === "import") {
            const b = await readBody(req);
            const db = await store.readDB();
            const input = Array.isArray(b.rows) ? b.rows : [];
            const ordered = String(input[0]?.at) > String(input.at(-1)?.at) ? [...input].reverse() : input;
            const rows = ordered.map((r) => manualTxFields({ ...r, kind: r.amount > 0 ? "입금" : "출금", amount: Math.abs(r.amount), bankId: b.bankId }, db)).filter(Boolean).sort(byAt);
            if (!rows.length) return send(res, 400, { error: "가져올 거래가 없습니다. 은행과 엑셀 내용을 확인하세요" });
            const last = rows.at(-1);
            const nearby = (await store.listTransactionsRange(rows[0].at.slice(0, 10), "9999-12-31")).filter((t) => t.bankId === last.bankId && t.status === "ok" && BALANCE_KINDS.includes(t.kind));
            const plan = matchStatement(rows, nearby);
            const matched = new Set(plan.map((p) => p.match?.id));
            const later = nearby.filter((t) => String(t.at) > String(last.at) && !matched.has(t.id));
            const target = b.commit ? db : structuredClone(db);
            const balanceResult = last.balance == null ? "" : settleStatementBalance(target, last, later);
            const settled = balanceResult === "applied";
            if (b.commit) {
                const patchMatch = ({ row, match }) => {
                    const patch = { ...(match.balance == null && row.balance != null && { balance: row.balance }), ...(settled && { undoBalance: null }) };
                    return Object.keys(patch).length && store.updateTransaction(match.id, patch);
                };
                await Promise.all([
                    ...plan.map((p) => (p.match ? patchMatch(p) : store.addTransaction({ id: genId(), ...p.row, imported: true, undoBalance: null }))),
                    ...(settled ? later.map((t) => store.updateTransaction(t.id, { undoBalance: t.undoBalance })) : []),
                    settled && store.writeDB(db),
                ]);
            }
            return send(res, 200, {
                rows: plan.map(({ row, match }) => ({ ...row, match: match ? { at: match.at, title: match.memo || match.title } : null })),
                skipped: input.length - rows.length,
                balanceResult,
                currentBalances: target.currentBalances || {},
            });
        }
        if (method === "POST") {
            const b = await readBody(req);
            const db = await store.readDB();
            const fields = manualTxFields(b, db);
            if (!fields) return send(res, 400, { error: MANUAL_TX_ERROR });
            const tx = { id: genId(), ...fields };
            const balanceResult = applyBalance(db, tx);
            await Promise.all([store.addTransaction(tx), balanceResult === "applied" && store.writeDB(db)]);
            return send(res, 200, { transaction: tx, balanceResult, currentBalances: db.currentBalances || {} });
        }
        if (method === "PUT" && id) {
            const b = await readBody(req);
            if (!("kind" in b)) {
                const tx = await store.updateTransaction(id, { memo: String(b.memo || "").trim() });
                return tx ? send(res, 200, tx) : send(res, 404, { error: "거래를 찾을 수 없습니다" });
            }
            const [db, old] = await Promise.all([store.readDB(), store.getTransaction(id)]);
            if (!old) return send(res, 404, { error: "거래를 찾을 수 없습니다" });
            if (!old.manual) return send(res, 400, { error: "직접 추가한 거래만 수정할 수 있습니다" });
            const fields = manualTxFields(b, db);
            if (!fields) return send(res, 400, { error: MANUAL_TX_ERROR });
            const reverted = revertBalance(db, old);
            const next = { ...old, ...fields };
            const balanceResult = applyBalance(db, next);
            await Promise.all([store.updateTransaction(id, next), (reverted || balanceResult === "applied") && store.writeDB(db)]);
            return send(res, 200, { transaction: next, balanceResult, reverted, currentBalances: db.currentBalances || {} });
        }
        if (method === "DELETE") {
            if (id) {
                const [db, old] = await Promise.all([store.readDB(), store.deleteTransaction(id)]);
                const reverted = !!old && revertBalance(db, old);
                if (reverted) await store.writeDB(db);
                return send(res, 200, { ok: true, reverted, currentBalances: db.currentBalances || {} });
            }
            await store.clearTransactions();
            const db = await store.readDB();
            db.currentBalances = {};
            db.cardStats = {};
            await store.writeDB(db);
            return send(res, 200, { ok: true, cleared: true });
        }
    }

    if (collection === "monthly") {
        if (method === "GET") return send(res, 200, id ? await store.readMonthly(id) : await store.listMonthly());
        if (method === "POST") {
            const body = await readBody(req);
            if (!isMonth(body.month)) return send(res, 400, { error: "잘못된 월 형식" });
            await store.writeMonthly(body);
            return send(res, 200, body);
        }
        if (method === "DELETE") {
            await store.deleteMonthly(id);
            return send(res, 200, { ok: true });
        }
    }

    if (collection === "receipts") {
        if (method === "POST") {
            const match = String((await readBody(req)).data || "").match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
            if (!match) return send(res, 400, { error: "JPEG 이미지가 아닙니다" });
            const data = Buffer.from(match[1], "base64");
            if (data.length > 3 * 1024 * 1024) return send(res, 413, { error: "이미지가 너무 큽니다" });
            const receiptId = genId();
            await store.putReceipt(receiptId, data);
            return send(res, 200, { id: receiptId });
        }
        if (method === "GET" && isReceiptId(id)) return sendReceipt(res, id);
    }

    if (collection === "trips" && parts[3] === "share" && ["POST", "DELETE"].includes(method)) {
        const db = await store.readDB();
        const trip = db.trips.find((t) => t.id === id);
        if (!trip) return send(res, 404, { error: "모임을 찾을 수 없습니다" });
        if (method === "POST") trip.shareToken ||= crypto.randomBytes(18).toString("base64url");
        else delete trip.shareToken;
        await store.writeDB(db);
        return send(res, 200, trip);
    }

    if (collection === "balances" && method === "PUT" && id) {
        const { amount } = await readBody(req);
        const db = await store.readDB();
        if (!db.banks.find((b) => b.id === id)) return send(res, 404, { error: "은행을 찾을 수 없습니다" });
        db.currentBalances = db.currentBalances || {};
        db.currentBalances[id] = { amount: Number(amount) || 0, at: kstNow(), manual: true };
        await store.writeDB(db);
        return send(res, 200, db.currentBalances[id]);
    }

    if (collection === "banks" && id === "reorder" && method === "POST") {
        const { ids } = await readBody(req);
        if (!Array.isArray(ids)) return send(res, 400, { error: "잘못된 순서 데이터" });
        const db = await store.readDB();
        db.banks = [
            ...ids.map((i) => db.banks.find((b) => b.id === i)).filter(Boolean),
            ...db.banks.filter((b) => !ids.includes(b.id)),
        ];
        await store.writeDB(db);
        return send(res, 200, { ok: true });
    }

    if (collection in LISTS) {
        const list = collection === "categories" ? await readCategories() : await store.readList(collection);
        if (method === "GET") return send(res, 200, list);
        const toApplebook = (action, values) => {
            const key = APPLEBOOK_KEYS[collection]?.[action];
            return key ? pushApplebook({ [key]: values }) : undefined;
        };
        if (collection === "sales" && id === "applebook" && method === "POST") {
            if (!APPLEBOOK_SYNC_KEY) return send(res, 503, { error: "Render 환경변수 APPLEBOOK_SYNC_KEY가 설정되지 않았습니다" });
            const { dryRun } = await readBody(req);
            const [categories, products, contacts] = await Promise.all([readCategories(), store.readList("products"), store.readList("addresses")]);
            const result = await pushApplebook({ sales: list, categories, products, contacts, full: true, dryRun: dryRun !== false });
            return send(res, result.error ? 502 : 200, result);
        }
        if (collection === "addresses" && id === "import" && method === "POST") {
            const { rows } = await readBody(req);
            if (!Array.isArray(rows)) return send(res, 400, { error: "가져올 행이 없습니다" });
            const counts = { added: 0, updated: 0, same: 0, invalid: 0 };
            for (const row of rows) {
                const contact = normalize("addresses", row && typeof row === "object" ? row : {});
                counts[contact.name ? upsertContact(list, contact) : "invalid"]++;
            }
            if (counts.added || counts.updated) await store.writeList("addresses", list);
            return send(res, 200, { contacts: list, ...counts, applebook: counts.added || counts.updated ? await toApplebook("put", list) : undefined });
        }
        if (method === "DELETE" && id) {
            if (collection === "categories" && (id === "apple" || (await categoryInUse(id)))) return send(res, 409, { error: id === "apple" ? "사과 분류는 지울 수 없습니다" : "이 분류를 쓰는 판매나 가격이 있어 지울 수 없습니다" });
            await store.writeList(collection, list.filter((x) => x.id !== id));
            return send(res, 200, { ok: true, applebook: await toApplebook("del", [id]) });
        }
        if (method === "POST" || (method === "PUT" && id)) {
            const prev = method === "PUT" ? list.find((x) => x.id === id) : { id: genId() };
            if (!prev) return send(res, 404, { error: "찾을 수 없습니다" });
            const body = normalize(collection, await readBody(req));
            const item = { ...prev, ...body, id: prev.id };
            if (LISTS[collection].some((k) => !item[k])) return send(res, 400, { error: "필수 항목을 입력하세요" });
            const next = method === "PUT" ? list.map((x) => (x.id === id ? item : x)) : [...list, item];
            const contacts = collection === "addresses" ? next : collection === "sales" ? await syncSaleContacts(prev, body, item) : null;
            await Promise.all([store.writeList(collection, next), collection === "sales" && contacts && store.writeList("addresses", contacts)]);
            return send(res, 200, { item, contacts, applebook: await toApplebook("put", [item]) });
        }
    }

    if (COLLECTIONS.includes(collection)) {
        const db = await store.readDB();
        if (method === "POST" || method === "PUT") {
            const prev = method === "POST" ? { id: genId() } : db[collection].find((x) => x.id === id);
            if (!prev) return send(res, 404, { error: "찾을 수 없습니다" });
            const body = await readBody(req);
            const secretKey = SECRET_OF[collection];
            const secret = secretKey && body[secretKey];
            if (secret && !dataKey) return send(res, 503, { error: "DATA_KEY가 설정되지 않았습니다" });
            const item = { ...prev, ...normalize(collection, body), id: prev.id };
            db[collection] = method === "POST" ? [...db[collection], item] : db[collection].map((x) => (x.id === id ? item : x));
            if (secret) storeSecret(db, item.id, { [secretKey]: String(secret) });
            await store.writeDB(db);
            if (collection === "trips") await dropReceipts(prev, item);
            return send(res, 200, item);
        }
        if (method === "DELETE") {
            if (collection === "banks") {
                db.cards.filter((c) => c.bankId === id).forEach((c) => delete db.secrets[c.id]);
                db.cards = db.cards.filter((c) => c.bankId !== id);
                db.fixedExpenses = db.fixedExpenses.filter((e) => e.bankId !== id);
            }
            const removed = db[collection].find((x) => x.id === id);
            db[collection] = db[collection].filter((x) => x.id !== id);
            delete db.secrets[id];
            await store.writeDB(db);
            if (collection === "trips") await dropReceipts(removed);
            return send(res, 200, { ok: true });
        }
    }

    send(res, 404, { error: "잘못된 요청" });
};

const serveStatic = (req, res, urlPath) => {
    const rel = urlPath === "/" ? "index.html" : decodeURIComponent(urlPath.slice(1));
    const filePath = path.join(PUBLIC_DIR, rel);
    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        return res.end("Not Found");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
};

const route = async (req, res, urlPath) => {
    if (urlPath === "/api/login" || urlPath === "/api/logout") return handleAuth(req, res, urlPath.split("/")[2]);
    if (urlPath === "/api/ingest") return handleIngest(req, res);
    if (urlPath.startsWith("/api/share/")) return handleShare(req, res, urlPath.split("/").slice(3));
    if (urlPath.startsWith("/api/")) {
        if (!isAuthed(req) && !(urlPath.startsWith("/api/transactions") && ingestAuthed(req))) return send(res, 401, { error: "로그인이 필요합니다" });
        if (urlPath.startsWith("/api/system/")) return handleSystem(req, res, urlPath.split("/")[3]);
        return handleApi(req, res, urlPath.split("/").slice(1));
    }
    if ((urlPath === "/" || urlPath === "/index.html") && !isAuthed(req)) {
        res.writeHead(302, { Location: "/login.html" });
        return res.end();
    }
    serveStatic(req, res, urlPath);
};

const server = http.createServer(async (req, res) => {
    try {
        const urlPath = req.url.split("?")[0];
        if (req.method === "GET") return await route(req, res, urlPath);
        await readRawBody(req);
        if (urlPath === "/api/receipts") return await route(req, res, urlPath);
        await serialize(() => route(req, res, urlPath));
    } catch (err) {
        send(res, 500, { error: err.message });
    }
});

(async () => {
    await store.init();
    SESSION_SECRET = await store.secret();
    server.listen(PORT, () => console.log(`가계부 도우미 실행 중 (${DATABASE_URL ? "postgres" : "file"} 저장): http://localhost:${PORT}`));
})().catch((err) => {
    console.error("서버 시작 실패:", err);
    process.exit(1);
});
