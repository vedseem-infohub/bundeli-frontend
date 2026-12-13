// Bundelikalavritt Frontend Centralized API Client

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api";

const DEFAULT_FALLBACK_IMAGE =
  "https://images.unsplash.com/photo-1579783902614-a3fb3927b675?auto=format&fit=crop&w=1000&q=80";

/**
 * Inject on-the-fly CDN optimization parameters (AVIF/WebP auto-format, smart quality,
 * and responsive width resizing) for Cloudinary & Unsplash URLs.
 */
export function optimizeImageUrl(url, options = {}) {
  if (!url || typeof url !== "string") return url;
  const trimmed = url.trim();
  if (!trimmed) return trimmed;

  const {
    width = 1000,
    height,
    crop,
    quality = "q_auto:good",
    format = "f_auto",
  } = options;

  // 1. Optimize Cloudinary Image URLs
  if (
    trimmed.includes("res.cloudinary.com") &&
    trimmed.includes("/image/upload/") &&
    !/\.svg(\?|$)/i.test(trimmed)
  ) {
    const marker = "/image/upload/";
    const idx = trimmed.indexOf(marker);
    const prefix = trimmed.slice(0, idx + marker.length);
    const suffix = trimmed.slice(idx + marker.length);

    // Avoid double-transforming URLs that already have transformation directives
    const firstSeg = suffix.split("/")[0] || "";
    const alreadyTransformed =
      /^(f_|q_|w_|h_|c_|dpr_)/.test(firstSeg) ||
      (firstSeg.includes(",") && /[a-z]+_[a-z0-9:]+/i.test(firstSeg));

    if (!alreadyTransformed) {
      const cropMode = crop || (height ? "c_fill,g_auto" : "c_limit");
      const transforms = [
        format,
        quality,
        cropMode,
        width ? `w_${width}` : "",
        height ? `h_${height}` : "",
      ]
        .filter(Boolean)
        .join(",");

      return `${prefix}${transforms}/${suffix}`;
    }
  }

  // 2. Optimize Unsplash URLs
  if (trimmed.includes("images.unsplash.com")) {
    try {
      const parsed = new URL(trimmed);
      parsed.searchParams.set("auto", "format");
      parsed.searchParams.set("fit", "crop");
      if (width) {
        const existingW = Number(parsed.searchParams.get("w"));
        if (!existingW || existingW > width || options.width) {
          parsed.searchParams.set("w", String(width));
        }
      }
      if (height) {
        parsed.searchParams.set("h", String(height));
      }
      if (!parsed.searchParams.has("q") || options.width) {
        parsed.searchParams.set("q", "80");
      }
      return parsed.toString();
    } catch {
      return trimmed;
    }
  }

  return trimmed;
}

/**
 * Universal safe image URL resolver for artworks, categories, banners, etc.
 * Supports string URLs, Cloudinary objects ({ url, publicId }), and arrays,
 * with automatic CDN format/quality/size optimization.
 *
 * @param {string|object|Array} source
 * @param {string|object} optionsOrFallback - Either an options object ({ width, height, crop, quality, fallback }) or a fallback URL string
 * @param {string} [maybeFallback] - Optional fallback URL string when second arg is options
 */
export function getImageUrl(source, optionsOrFallback, maybeFallback) {
  let options = {};
  let fallback = DEFAULT_FALLBACK_IMAGE;

  if (typeof optionsOrFallback === "string") {
    fallback = optionsOrFallback;
  } else if (optionsOrFallback && typeof optionsOrFallback === "object") {
    options = optionsOrFallback;
    if (optionsOrFallback.fallback) fallback = optionsOrFallback.fallback;
  }

  if (typeof maybeFallback === "string") {
    fallback = maybeFallback;
  }

  let resolved = "";

  if (!source) {
    resolved = fallback;
  } else if (Array.isArray(source)) {
    if (source.length === 0) {
      resolved = fallback;
    } else {
      const first = source[0];
      if (typeof first === "string") resolved = first.trim() || fallback;
      else if (first && typeof first === "object" && first.url) resolved = first.url;
      else resolved = fallback;
    }
  } else if (typeof source === "string") {
    resolved = source.trim() ? source.trim() : fallback;
  } else if (typeof source === "object" && source.url) {
    resolved = source.url;
  } else {
    resolved = fallback;
  }

  return optimizeImageUrl(resolved, options);
}

// In-memory cache & promise deduplication for GET requests
const apiCache = new Map();
const inFlightRequests = new Map();
const CACHE_TTL_MS = 60 * 1000; // 60s cache TTL

/**
 * Execute HTTP requests to backend API with automatic error handling,
 * in-memory caching, and concurrent request deduplication
 */
async function fetchApi(endpoint, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const url = `${API_BASE}${endpoint}`;

  // Only cache and deduplicate GET requests
  if (method === "GET") {
    const cached = apiCache.get(endpoint);
    const now = Date.now();
    if (cached && now - cached.timestamp < CACHE_TTL_MS) {
      return cached.data;
    }

    if (inFlightRequests.has(endpoint)) {
      return inFlightRequests.get(endpoint);
    }
  } else {
    // Mutations invalidate GET cache
    apiCache.clear();
  }

  const config = {
    credentials: "include",
    ...options,
  };

  if (config.body && !(config.body instanceof FormData)) {
    config.headers = {
      "Content-Type": "application/json",
      ...(config.headers || {}),
    };
  }

  const requestPromise = (async () => {
    try {
      const res = await fetch(url, config);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || `API Error (${res.status})`);
      }

      if (method === "GET") {
        apiCache.set(endpoint, { data, timestamp: Date.now() });
      }

      return data;
    } finally {
      if (method === "GET") {
        inFlightRequests.delete(endpoint);
      }
    }
  })();

  if (method === "GET") {
    inFlightRequests.set(endpoint, requestPromise);
  }

  return requestPromise;
}

export const api = {
  // Hero Banners
  getBanners: async () => {
    try {
      const res = await fetchApi("/banners/active");
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  // Categories
  getCategories: async () => {
    try {
      const res = await fetchApi("/categories");
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  // Artworks
  getArtworks: async (params = {}) => {
    try {
      const query = new URLSearchParams(params).toString();
      const res = await fetchApi(`/artworks${query ? `?${query}` : ""}`);
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  // New Arrivals
  getNewArrivals: async () => {
    try {
      const res = await fetchApi("/artworks/new-arrivals");
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  // Single Artwork
  getArtworkByIdOrSlug: async (idOrSlug) => {
    try {
      const res = await fetchApi(`/artworks/${idOrSlug}`);
      return res.data || null;
    } catch {
      return null;
    }
  },

  // Thematic Heritage Collections (Derived from real catalog artworks)
  getCollections: async () => {
    try {
      const artworks = await api.getArtworks();
      if (!artworks || artworks.length === 0) return [];

      const collectionsMap = new Map();
      artworks.forEach((art) => {
        const slug = art.collectionSlug || "bundelkhand-heritage";
        const title = art.collectionName || "The Bundelkhand Heritage Collection";
        if (!collectionsMap.has(slug)) {
          collectionsMap.set(slug, {
            id: `col-${slug}`,
            slug,
            title,
            tagline: art.style ? `Masters of ${art.style}` : "Heritage Royal Collection",
            description:
              art.description ||
              "Curated collection celebrating royal court art, fresco paintings, and architectural motifs.",
            story:
              art.story ||
              art.description ||
              "Assembled by resident cultural historians to explore architecture, mythology, and regional folklore.",
            coverImage: getImageUrl(art.images || art.image),
            bannerImage: getImageUrl(art.images || art.image),
            artworkCount: 0,
            artworks: [],
          });
        }
        const col = collectionsMap.get(slug);
        col.artworkCount += 1;
        col.artworks.push(art);
      });
      return Array.from(collectionsMap.values());
    } catch {
      return [];
    }
  },

  getCollectionBySlug: async (slug) => {
    try {
      const artworks = await api.getArtworks({ collectionSlug: slug });
      if (!artworks || artworks.length === 0) return null;
      const first = artworks[0];
      return {
        id: `col-${slug}`,
        slug,
        title: first.collectionName || "Thematic Heritage Collection",
        tagline: first.style ? `Masters of ${first.style}` : "Heritage Royal Collection",
        description:
          first.story ||
          first.description ||
          "Curated collection celebrating royal court art, fresco paintings, and architectural motifs.",
        story: first.story || first.description || "",
        coverImage: getImageUrl(first.images || first.image),
        bannerImage: getImageUrl(first.images || first.image),
        artworkCount: artworks.length,
        artworks,
      };
    } catch {
      return null;
    }
  },

  // Cultural Achievements
  getAchievements: async (type = "") => {
    try {
      const res = await fetchApi(`/achievements${type ? `?type=${type}` : ""}`);
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  // Celebrity Patron Acquisitions
  getCelebrityPaintings: async () => {
    try {
      const res = await fetchApi("/celebrity-paintings");
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  // News & Press Releases
  getNews: async () => {
    try {
      const res = await fetchApi("/news");
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  // Blogs & Heritage Essays
  getBlogs: async (query = "") => {
    try {
      const res = await fetchApi(`/blogs${query}`);
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  getBlogByIdOrSlug: async (idOrSlug) => {
    try {
      const res = await fetchApi(`/blogs/${idOrSlug}`);
      return res.data || null;
    } catch {
      return null;
    }
  },

  // Patron Reviews
  getReviews: async (params = {}) => {
    try {
      const query = new URLSearchParams(params).toString();
      const res = await fetchApi(`/reviews${query ? `?${query}` : ""}`);
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  submitReview: async (reviewData) => {
    return await fetchApi("/reviews", {
      method: "POST",
      body: JSON.stringify(reviewData),
    });
  },

  // Master Artists & Hereditary Guilds
  getArtists: async (params = {}) => {
    try {
      const query = new URLSearchParams(params).toString();
      const res = await fetchApi(`/artists${query ? `?${query}` : ""}`);
      return res.data && res.data.length > 0 ? res.data : null;
    } catch {
      return null;
    }
  },

  getArtistBySlug: async (slugOrId) => {
    try {
      const res = await fetchApi(`/artists/${slugOrId}`);
      return res.data || null;
    } catch {
      return null;
    }
  },

  // Atelier Contact & Social Media Information
  getContactInfo: async () => {
    try {
      const res = await fetchApi("/auth/contact-info");
      return res?.data || null;
    } catch {
      return null;
    }
  },

  // User Artwork Selections & Inquiries
  recordSelection: async (selectionData) => {
    try {
      return await fetchApi("/user/selections", {
        method: "POST",
        body: JSON.stringify(selectionData),
      });
    } catch (err) {
      console.warn("Failed to record selection to backend:", err?.message);
      return null;
    }
  },
};

export default api;

