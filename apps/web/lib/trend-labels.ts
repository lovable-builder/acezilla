export const SOURCE_LABEL: Record<string, { name: string; own: boolean }> = {
  wikipedia_views: { name: "Public interest (Wikipedia)", own: false },
  google_trends: { name: "Search interest in Poland (Google Trends)", own: false },
  amazon_pl: { name: "Amazon.pl listings (scanner)", own: false },
  aliexpress: { name: "AliExpress orders (scanner)", own: false },
  allegro_market: { name: "Allegro market sales (scanner)", own: false },
  news_pl: { name: "Polish news coverage", own: false },
  google_keywords: { name: "Search demand (Google)", own: false },
  meta_ad_library: { name: "Active ads in Poland (Meta Ad Library, scanner)", own: false },
  tiktok_trends: { name: "TikTok hashtag views in Poland (scanner)", own: false },
  tiktok_own_ads: { name: "Your ads", own: true },
  youtube: { name: "Video interest (YouTube)", own: false },
};

