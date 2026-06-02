# TikTok Profile Scraper (Apify actor)

Scrape per-video stats from TikTok profiles: **views, likes, saves, comments, shares**.

## How it works

Reverse-engineering TikTok's request signing (`X-Bogus` / `msToken`) is fragile and breaks
often. Instead this actor drives a real headless Chromium with Playwright:

1. Load the profile page → parse the first batch of videos from the embedded
   `__UNIVERSAL_DATA_FOR_REHYDRATION__` JSON.
2. Auto-scroll the feed. TikTok itself fires the signed `/api/post/item_list/` XHR.
3. Intercept those responses and read the raw `statistics` object — no signing needed.
4. Push one record per video to the dataset.

## Input

| Field | Type | Default | Notes |
|---|---|---|---|
| `profiles` | string[] | — | Usernames (`@nasa`) or full profile URLs. **Required.** |
| `maxVideosPerProfile` | int | 100 | `0` = no limit (scroll to end). |
| `maxScrolls` | int | 80 | Safety cap on scroll iterations. |
| `proxyConfiguration` | object | Apify RESIDENTIAL | Datacenter IPs get blocked — use residential. |

## Output (one row per video)

```json
{
  "profile": "nasa",
  "videoId": "7298...",
  "url": "https://www.tiktok.com/@nasa/video/7298...",
  "description": "...",
  "createTime": "2024-01-12T10:30:00.000Z",
  "views": 1200000,
  "likes": 95000,
  "saves": 4300,
  "comments": 820,
  "shares": 1500,
  "scrapedAt": "2026-06-02T..."
}
```

### Stat mapping

| Output | TikTok field |
|---|---|
| views | `playCount` |
| likes | `diggCount` |
| comments | `commentCount` |
| shares | `shareCount` |
| **saves** | `collectCount` |

> ⚠️ **`saves` caveat:** TikTok frequently hides the collect/favorite count. When unavailable
> it comes back as `0` or `null`. The other four metrics are reliable.

## Run locally

```bash
npm install
npx playwright install chromium
apify run        # or: npm start
```

Set input in `storage/key_value_stores/default/INPUT.json` when running locally.

## Notes & limitations

- Private or empty profiles return 0 videos.
- Aggressive scraping triggers TikTok rate limits — keep concurrency low, use residential proxy.
- Scraping TikTok violates its Terms of Service. Use only for authorized / research purposes.
