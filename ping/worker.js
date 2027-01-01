export default {
    async scheduled(event, env) {
        const started = Date.now();
        const res = await fetch(env.TARGET_URL, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(75000) });
        await res.body?.cancel();
        console.log(JSON.stringify({ status: res.status, routing: res.headers.get("x-render-routing"), ms: Date.now() - started }));
        if (res.status >= 400) throw new Error(`핑 실패 ${res.status}`);
    },
};
