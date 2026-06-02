import { Actor } from 'apify';
import { PlaywrightCrawler, log } from 'crawlee';

await Actor.init();

/**
 * @typedef {Object} Input
 * @property {string[]} profiles
 * @property {number} maxVideosPerProfile
 * @property {number} maxScrolls
 * @property {object} proxyConfiguration
 */

/** @type {Input} */
const input = (await Actor.getInput()) ?? {};
const {
    profiles = [],
    maxVideosPerProfile = 100,
    maxScrolls = 80,
    proxyConfiguration: proxyInput = { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'] },
} = input;

if (!profiles.length) throw new Error('Input "profiles" is empty. Provide at least one username or profile URL.');

const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

// Normalize a username/URL into { username, url }.
const toProfileRequest = (raw) => {
    const s = String(raw).trim();
    if (s.startsWith('http')) {
        const username = (s.match(/@([\w.\-]+)/)?.[1]) ?? s;
        return { url: s.split('?')[0], username };
    }
    const username = s.replace(/^@/, '');
    return { url: `https://www.tiktok.com/@${username}`, username };
};

const startRequests = profiles.map((p) => {
    const { url, username } = toProfileRequest(p);
    return { url, userData: { username } };
});

// Pull the 5 metrics out of a raw TikTok item, tolerating stats / statsV2 shapes.
const extractStats = (item) => {
    const s = item.stats ?? {};
    const v2 = item.statsV2 ?? {};
    const num = (a, b) => {
        const val = a ?? b;
        if (val === undefined || val === null) return null;
        const n = Number(val);
        return Number.isFinite(n) ? n : null;
    };
    return {
        views: num(s.playCount, v2.playCount),
        likes: num(s.diggCount, v2.diggCount),
        // saves == "collect"/favorites. Often hidden by TikTok -> may be 0 or null.
        saves: num(s.collectCount, v2.collectCount),
        comments: num(s.commentCount, v2.commentCount),
        shares: num(s.shareCount, v2.shareCount),
    };
};

const mapItem = (item, username) => {
    const id = item.id ?? item.video?.id;
    return {
        profile: username,
        videoId: id,
        url: id ? `https://www.tiktok.com/@${username}/video/${id}` : null,
        description: item.desc ?? null,
        createTime: item.createTime ? new Date(Number(item.createTime) * 1000).toISOString() : null,
        ...extractStats(item),
        scrapedAt: new Date().toISOString(),
    };
};

const crawler = new PlaywrightCrawler({
    proxyConfiguration,
    maxRequestRetries: 3,
    navigationTimeoutSecs: 90,
    requestHandlerTimeoutSecs: 600,
    launchContext: {
        launchOptions: {
            args: ['--disable-blink-features=AutomationControlled'],
        },
    },
    preNavigationHooks: [
        async ({ page, request }) => {
            // Collected items keyed by video id, shared for this request.
            const collected = new Map();
            request.userData.collected = collected;

            // Intercept the XHR that TikTok fires while scrolling the profile feed.
            page.on('response', async (response) => {
                const u = response.url();
                if (!u.includes('/api/post/item_list/')) return;
                try {
                    const json = await response.json();
                    for (const it of json.itemList ?? []) {
                        if (it?.id) collected.set(it.id, it);
                    }
                } catch {
                    // non-JSON / blocked response, ignore
                }
            });
        },
    ],
    async requestHandler({ page, request }) {
        const { username } = request.userData;
        /** @type {Map<string, any>} */
        const collected = request.userData.collected;
        log.info(`Scraping profile @${username}`);

        // First batch is embedded in the page's hydration JSON (no scroll needed).
        try {
            const embedded = await page.evaluate(() => {
                const el = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
                if (!el) return [];
                const data = JSON.parse(el.textContent);
                const scope = data?.__DEFAULT_SCOPE__ ?? {};
                const out = [];
                for (const v of Object.values(scope)) {
                    if (v && typeof v === 'object' && Array.isArray(v.itemList)) out.push(...v.itemList);
                }
                return out;
            });
            for (const it of embedded) if (it?.id) collected.set(it.id, it);
        } catch (e) {
            log.debug(`Embedded parse failed for @${username}: ${e.message}`);
        }

        const target = maxVideosPerProfile > 0 ? maxVideosPerProfile : Infinity;
        let lastCount = collected.size;
        let stagnant = 0;

        for (let i = 0; i < maxScrolls && collected.size < target; i++) {
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
            await page.waitForTimeout(1500 + Math.random() * 1500);

            if (collected.size === lastCount) {
                stagnant++;
                if (stagnant >= 4) {
                    log.info(`@${username}: no new videos after ${stagnant} scrolls, stopping.`);
                    break;
                }
            } else {
                stagnant = 0;
                lastCount = collected.size;
                log.info(`@${username}: ${collected.size} videos so far`);
            }
        }

        const items = [...collected.values()]
            .slice(0, maxVideosPerProfile > 0 ? maxVideosPerProfile : undefined)
            .map((it) => mapItem(it, username));

        if (!items.length) {
            log.warning(`@${username}: 0 videos collected. Profile may be private, empty, or rate-limited.`);
        }
        await Actor.pushData(items);
        log.info(`@${username}: pushed ${items.length} videos.`);
    },
    async failedRequestHandler({ request }) {
        log.error(`Profile request failed: ${request.url}`);
    },
});

await crawler.run(startRequests);
await Actor.exit();
