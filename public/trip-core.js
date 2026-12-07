const won = (n) => `${new Intl.NumberFormat("ko-KR").format(Number(n) || 0)}원`;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const card = (inner) => `<div class="bg-white rounded-xl shadow-sm border border-slate-200 p-4">${inner}</div>`;

const emptyState = (msg) => `<p class="text-center text-slate-400 py-10">${msg}</p>`;

const statTile = (label, value, sub, color = "text-slate-800") => `<div class="rounded-xl border border-slate-200 bg-slate-50 px-2 py-3 text-center">
    <p class="text-xs text-slate-500">${label}</p>
    <p class="text-base font-bold tabular-nums whitespace-nowrap ${color}">${value}</p>
    <p class="text-[11px] text-slate-400">${sub}</p>
</div>`;

const SPLIT_MODES = { team: "참가 단위별 균등", head: "인원수 비례" };

const tripPeriod = (t) => (t.start || t.end ? `${t.start.replace(/-/g, ".")} ~ ${t.end.replace(/-/g, ".")}` : "");

const memberLabel = (m) => `${m.name}${m.heads > 1 ? ` (${m.heads}명)` : ""}`;

const sortedItems = (trip) => [...trip.items].sort((a, b) => a.at.localeCompare(b.at));

const meOf = (members) => members.find((m) => m.me) || members.find((m) => m.name === "나") || members[0];

const tripTotal = (trip) => trip.items.reduce((s, i) => s + i.amount, 0);

const payerIdOf = (trip, item) => item.payerId || meOf(trip.members)?.id;

const itemNote = (trip, item) => {
    const sharers = trip.members.filter((m) => item.shareIds.includes(m.id)).map((m) => m.name);
    return `${trip.members.find((m) => m.id === payerIdOf(trip, item))?.name || "미지정"} 결제${sharers.length ? ` · ${sharers.join(", ")}만 부담` : ""}`;
};

function settleTrip(trip) {
    const weight = (m) => (trip.splitMode === "head" ? m.heads : 1);
    const rows = trip.members.map((m) => ({ ...m, paid: 0, owed: 0 }));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    let unpaid = 0;
    trip.items.forEach((it) => {
        const payer = byId[payerIdOf(trip, it)];
        if (payer) payer.paid += it.amount;
        else unpaid += it.amount;
        const picked = it.shareIds.map((id) => byId[id]).filter(Boolean);
        const targets = picked.length ? picked : rows;
        if (!targets.length) return;
        const totalWeight = targets.reduce((s, r) => s + weight(r), 0);
        let rest = it.amount;
        targets.forEach((r) => {
            const part = Math.trunc((it.amount * weight(r)) / totalWeight);
            r.owed += part;
            rest -= part;
        });
        (targets.includes(payer) ? payer : targets[0]).owed += rest;
    });
    rows.forEach((r) => (r.net = r.paid - r.owed));
    const pool = rows.map(({ name, net }) => ({ name, net }));
    const debtors = pool.filter((p) => p.net < 0).sort((a, b) => a.net - b.net);
    const creditors = pool.filter((p) => p.net > 0).sort((a, b) => b.net - a.net);
    const transfers = [];
    while (debtors.length && creditors.length) {
        const amount = Math.min(-debtors[0].net, creditors[0].net);
        transfers.push({ from: debtors[0].name, to: creditors[0].name, amount });
        debtors[0].net += amount;
        creditors[0].net -= amount;
        if (!debtors[0].net) debtors.shift();
        if (!creditors[0].net) creditors.shift();
    }
    return { rows, transfers, unpaid, total: tripTotal(trip) };
}

const tripHeadHtml = (trip, s, actions = "", showMe = true) => {
    const me = showMe && meOf(trip.members);
    return card(`
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <p class="text-lg font-bold text-slate-800">${esc(trip.name)} ${trip.closed ? `<span class="align-middle text-xs font-normal px-2 py-0.5 rounded bg-slate-100 text-slate-500">🔒 마감</span>` : ""}</p>
                <p class="text-sm text-slate-500 mt-1">${tripPeriod(trip) || "기간 미지정"} · ${SPLIT_MODES[trip.splitMode]}</p>
                <div class="mt-2 flex flex-wrap gap-1">${trip.members.map((m) => `<span class="inline-block text-xs px-2 py-0.5 rounded ${m === me ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-600"}">${esc(memberLabel(m))}${m === me ? " · 본인" : ""}</span>`).join("")}</div>
            </div>
            ${actions ? `<div class="flex items-center gap-3 shrink-0">${actions}</div>` : ""}
        </div>
        <div class="grid grid-cols-3 gap-2 mt-4">
            ${statTile("총 경비", won(s.total), `${trip.items.length}건`)}
            ${statTile("참가", `${trip.members.length}곳`, `총 ${trip.members.reduce((n, m) => n + m.heads, 0)}명`)}
            ${statTile("송금", `${s.transfers.length}건`, "정산 결과 기준")}
        </div>`);
};

const tripItemsHtml = (trip, editable) =>
    trip.items.length
        ? `<div>${sortedItems(trip)
              .map(
                  (i) => `<div ${editable ? `onclick="editTripItem('${i.id}')"` : ""} class="flex items-center gap-3 py-2.5 border-b border-slate-100 last:border-0 ${editable ? "cursor-pointer hover:bg-slate-50" : ""}">
                <span class="text-xs text-slate-400 tabular-nums w-12 shrink-0">${i.at.slice(5) || "—"}</span>
                <span class="flex-1 text-sm text-slate-700 truncate">${esc(i.title)}
                    <span class="text-xs text-slate-400">(${esc(itemNote(trip, i))})</span>
                    ${i.txId ? `<span class="text-xs text-sky-500" title="수집된 거래에서 담은 항목">📩</span>` : ""}
                    ${i.memo ? `<span class="text-xs text-slate-400">${esc(i.memo)}</span>` : ""}
                </span>
                ${i.receipts?.length ? `<button onclick="event.stopPropagation(); showReceipts('${i.id}')" class="shrink-0 text-xs px-2 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100" title="증빙 이미지 보기">🧾 ${i.receipts.length}</button>` : ""}
                <span class="font-bold tabular-nums text-sm shrink-0 text-slate-800">${won(i.amount)}</span>
            </div>`
              )
              .join("")}</div>
            <div class="flex items-center justify-between gap-3 pt-3 mt-1 border-t-2 border-slate-200">
                <span class="text-sm font-bold text-slate-600 whitespace-nowrap">합계 <span class="text-xs font-normal text-slate-400">${trip.items.length}건</span></span>
                <span class="font-bold tabular-nums text-indigo-600 whitespace-nowrap">${won(tripTotal(trip))}</span>
            </div>`
        : emptyState("담긴 경비가 없습니다.");

const tripSettlementHtml = (trip, s) => {
    if (trip.members.length < 2) return `<p class="text-sm text-slate-400 py-2">참가자를 2곳 이상 등록하면 정산 결과가 표시됩니다.</p>`;
    const settleRows = s.rows
        .map(
            ({ net, ...r }) => `<tr class="border-b border-slate-100">
                <td class="py-2 px-2 font-medium text-slate-700 whitespace-nowrap">${esc(memberLabel(r))}</td>
                <td class="py-2 px-2 text-right tabular-nums whitespace-nowrap">${won(r.paid)}</td>
                <td class="py-2 px-2 text-right tabular-nums whitespace-nowrap">${won(r.owed)}</td>
                <td class="py-2 px-2 text-right tabular-nums font-bold whitespace-nowrap ${net > 0 ? "text-green-600" : net < 0 ? "text-red-500" : "text-slate-400"}">${net > 0 ? `${won(net)} 받음` : net < 0 ? `${won(-net)} 보냄` : "정산 없음"}</td>
            </tr>`
        )
        .join("");
    const transferRows = s.transfers.length
        ? s.transfers
              .map(
                  (t) => `<div class="flex items-center justify-between gap-3 py-2 border-b border-slate-100 last:border-0 text-sm">
                <span class="text-slate-700">${esc(t.from)} <span class="text-slate-400">→</span> ${esc(t.to)}</span>
                <span class="font-bold tabular-nums text-indigo-600">${won(t.amount)}</span>
            </div>`
              )
              .join("")
        : `<p class="text-sm text-slate-400 py-2">송금할 내역이 없습니다.</p>`;
    return `${s.unpaid ? `<p class="text-xs text-amber-600 mb-2">⚠ 결제한 사람이 지정되지 않은 경비가 ${won(s.unpaid)} 있습니다. 지정해야 송금 목록이 맞습니다.</p>` : ""}
        <div class="overflow-x-auto">
            <table class="w-full text-sm">
                <thead>
                    <tr class="text-slate-500 border-b-2 border-slate-200 text-xs">
                        <th class="text-left py-2 px-2">참가자</th>
                        <th class="text-right py-2 px-2">낸 돈</th>
                        <th class="text-right py-2 px-2">부담액</th>
                        <th class="text-right py-2 px-2">차액</th>
                    </tr>
                </thead>
                <tbody>${settleRows}</tbody>
            </table>
        </div>
        <h4 class="font-bold text-slate-600 text-sm mt-4 mb-1">송금 목록</h4>
        ${transferRows}`;
};

let receiptBase = "/api/receipts";

const receiptUrl = (id) => `${receiptBase}/${id}`;

function showReceipts(itemId) {
    const item = currentTrip().items.find((i) => i.id === itemId);
    Swal.fire({
        title: esc(item.title),
        html: `<div class="max-h-[75vh] overflow-y-auto overscroll-contain space-y-3">${item.receipts.map((id) => `<img src="${receiptUrl(id)}" loading="lazy" onclick="openLightbox(this.src)" class="w-full rounded-lg border border-slate-200 cursor-zoom-in" />`).join("")}</div>`,
        width: 560,
        confirmButtonText: "닫기",
        confirmButtonColor: "#4f46e5",
    });
}

function openOverlay(className, innerHTML) {
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    const box = Object.assign(document.createElement("div"), { className: `fixed inset-0 z-[2000] ${className}`, innerHTML });
    const close = () => {
        box.remove();
        root.style.overflow = prevOverflow;
        document.removeEventListener("keydown", onKey, true);
    };
    const onKey = (e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        close();
    };
    document.addEventListener("keydown", onKey, true);
    root.style.overflow = "hidden";
    document.body.append(box);
    return { box, close };
}

function openLightbox(src) {
    const { box, close } = openOverlay(
        "flex bg-black/90 overflow-auto overscroll-contain cursor-zoom-out",
        `<img src="${src}" class="m-auto max-w-full" />
            <button type="button" class="fixed top-3 right-3 w-10 h-10 rounded-full bg-white/20 hover:bg-white/30 text-white text-xl" title="닫기">✕</button>`
    );
    box.onclick = close;
}
