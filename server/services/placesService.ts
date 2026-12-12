import {
  getISTParts,
  haversineDistanceKm,
  type DetectedLocationInfo,
  type Ground,
  type SportType,
} from '../../shared/contracts';
import { SERVER_CONFIG } from '../config';
import { HttpError } from '../data/types';
import { appCache } from '../utils/cache';

const GMP_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const PLACES_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

const PLACES_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.shortFormattedAddress',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.googleMapsUri',
  'places.types',
  'places.photos',
  'places.addressComponents',
].join(',');

interface GooglePlaceRaw {
  id?: string;
  displayName?: { text?: string; languageCode?: string };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  types?: string[];
  photos?: Array<{ name?: string; widthPx?: number; heightPx?: number }>;
  addressComponents?: Array<{
    longText?: string;
    shortText?: string;
    types?: string[];
  }>;
}

const FALLBACK_IMAGES: Record<SportType, string> = {
  Cricket: '/src/assets/images/ground_koramangala_cricket_1796404664825.jpg',
  Football: '/src/assets/images/ground_indiranagar_turf_1796404666464.jpg',
  Badminton: '/src/assets/images/ground_hsr_badminton_1796404664661.jpg',
  Basketball: '/src/assets/images/ground_jayanagar_courts_1796404663514.jpg',
  Volleyball: '/src/assets/images/ground_jayanagar_courts_1796404663514.jpg',
};

function inferSportTypes(name: string, types: string[] = []): SportType[] {
  const hay = `${name} ${types.join(' ')}`.toLowerCase();
  const matched: SportType[] = [];
  if (hay.includes('cricket')) matched.push('Cricket');
  if (hay.includes('football') || hay.includes('soccer') || hay.includes('turf')) matched.push('Football');
  if (hay.includes('badminton') || hay.includes('shuttle') || hay.includes('indoor')) matched.push('Badminton');
  if (hay.includes('basketball')) matched.push('Basketball');
  if (hay.includes('volleyball')) matched.push('Volleyball');

  if (matched.length === 0) {
    if (hay.includes('stadium') || hay.includes('athletic')) {
      return ['Cricket', 'Football'];
    }
    return ['Cricket', 'Football', 'Badminton'];
  }
  return matched;
}

function inferHourlyPrice(name: string, types: string[] = []): number {
  const hay = `${name} ${types.join(' ')}`.toLowerCase();
  if (
    hay.includes('municipal') ||
    hay.includes('public') ||
    hay.includes('corporation') ||
    hay.includes('playground') ||
    hay.includes('park') ||
    hay.includes('community')
  ) {
    return 0;
  }
  if (hay.includes('stadium') || hay.includes('arena') || hay.includes('complex')) {
    return 500;
  }
  if (hay.includes('turf') || hay.includes('club')) {
    return 600;
  }
  return 350;
}

function extractCityAndArea(place: GooglePlaceRaw): { city: string; area: string } {
  const comps = place.addressComponents || [];
  let city = '';
  let area = '';
  for (const c of comps) {
    const t = c.types || [];
    if (!area && (t.includes('sublocality_level_1') || t.includes('neighborhood') || t.includes('sublocality'))) {
      area = c.longText || c.shortText || '';
    }
    if (!city && (t.includes('locality') || t.includes('administrative_area_level_2'))) {
      city = c.longText || c.shortText || '';
    }
  }
  if (!city && place.formattedAddress) {
    const parts = place.formattedAddress.split(',').map((s) => s.trim());
    city = parts[parts.length - 3] || parts[0] || 'India';
  }
  if (!area) {
    area = place.shortFormattedAddress?.split(',')[0]?.trim() || city || 'Local Area';
  }
  return { city: city || 'India', area };
}

function mapPlaceToGround(
  place: GooglePlaceRaw,
  originLat?: number,
  originLng?: number
): Ground | null {
  const placeId = place.id;
  const name = place.displayName?.text?.trim();
  const lat = place.location?.latitude;
  const lng = place.location?.longitude;
  if (!placeId || !name || typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }

  const sportTypes = inferSportTypes(name, place.types);
  const pricePerHour = inferHourlyPrice(name, place.types);
  const { city, area } = extractCityAndArea(place);
  const distanceKm =
    typeof originLat === 'number' && typeof originLng === 'number'
      ? haversineDistanceKm(originLat, originLng, lat, lng)
      : 1.5;

  const photoName = place.photos?.[0]?.name;
  const imageUrl = photoName
    ? `/api/places/photo?name=${encodeURIComponent(photoName)}`
    : FALLBACK_IMAGES[sportTypes[0]];

  const now = getISTParts().timestampIST;
  return {
    id: `gplace-${placeId}`,
    placeId,
    source: 'google_places',
    name,
    nameMap: { en: name },
    city,
    area,
    address: place.formattedAddress || place.shortFormattedAddress || `${area}, ${city}`,
    distanceKm,
    coordinates: { lat, lng },
    sportTypes,
    pricePerHour,
    isFreeCommunity: pricePerHour === 0,
    amenities: [
      'Cash Pay at Counter',
      'Drinking Water',
      'Parking',
      ...(name.toLowerCase().includes('stadium') ? ['Floodlights', 'Gallery Seating'] : ['Night Lighting']),
    ],
    imageUrl,
    rating: typeof place.rating === 'number' ? Number(place.rating.toFixed(1)) : 4.4,
    userRatingCount: place.userRatingCount,
    googleMapsUri: place.googleMapsUri,
    isActive: true,
    latestConditionPulse: {
      status: 'playable',
      updatedByUid: 'google-places',
      updatedByName: 'Verified Venue',
      updatedAt: now,
    },
    createdAt: now,
  };
}

function checkQuotaResponse(res: Response, bodyText: string): void {
  if (
    res.status === 429 ||
    bodyText.includes('RESOURCE_EXHAUSTED') ||
    bodyText.includes('OVER_QUERY_LIMIT')
  ) {
    throw new HttpError(
      429,
      'Google Maps daily quota limit reached. Please try again later or switch to a billed key.',
      'GMP_QUOTA_EXCEEDED'
    );
  }
}

export async function reverseGeocodeLocation(
  lat: number,
  lng: number
): Promise<DetectedLocationInfo> {
  const key = SERVER_CONFIG.googleMapsApiKey;
  const roundedLat = lat.toFixed(3);
  const roundedLng = lng.toFixed(3);
  const cacheKey = `geocode:${roundedLat},${roundedLng}`;
  const cached = appCache.get<DetectedLocationInfo>(cacheKey);
  if (cached) return cached;

  if (!key) {
    return {
      lat,
      lng,
      city: 'Bengaluru',
      area: 'Near You',
      formattedAddress: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    };
  }

  const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(
    `${lat},${lng}`
  )}&key=${encodeURIComponent(key)}`;

  const res = await fetch(url, {
    headers: { 'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID },
  });
  const text = await res.text();
  checkQuotaResponse(res, text);

  if (!res.ok) {
    return {
      lat,
      lng,
      city: 'Near You',
      area: 'Current Location',
      formattedAddress: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    };
  }

  const data = JSON.parse(text) as {
    status?: string;
    results?: Array<{
      formatted_address?: string;
      address_components?: Array<{ long_name?: string; types?: string[] }>;
    }>;
  };

  if (data.status === 'OVER_QUERY_LIMIT') {
    throw new HttpError(429, 'Google Maps daily quota exceeded.', 'GMP_QUOTA_EXCEEDED');
  }

  const first = data.results?.[0];
  let city = '';
  let area = '';
  for (const comp of first?.address_components || []) {
    const types = comp.types || [];
    if (!area && (types.includes('sublocality_level_1') || types.includes('neighborhood') || types.includes('sublocality'))) {
      area = comp.long_name || '';
    }
    if (!city && (types.includes('locality') || types.includes('administrative_area_level_2'))) {
      city = comp.long_name || '';
    }
  }

  const info: DetectedLocationInfo = {
    lat,
    lng,
    city: city || 'Bengaluru',
    area: area || city || 'Near You',
    formattedAddress: first?.formatted_address || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
  };
  appCache.set(cacheKey, info, PLACES_CACHE_TTL_MS);
  return info;
}

export async function searchNearbySportsGrounds(
  lat: number,
  lng: number,
  sport?: string
): Promise<Ground[]> {
  const key = SERVER_CONFIG.googleMapsApiKey;
  if (!key) return [];

  const cacheKey = `places-nearby:${lat.toFixed(2)},${lng.toFixed(2)}:${(sport || 'all').toLowerCase()}`;
  const cached = appCache.get<Ground[]>(cacheKey);
  if (cached) return cached;

  const res = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': PLACES_FIELD_MASK,
      'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
    },
    body: JSON.stringify({
      includedTypes: ['stadium', 'sports_complex', 'athletic_field', 'sports_club'],
      maxResultCount: 12,
      rankPreference: 'DISTANCE',
      regionCode: 'IN',
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: 15000.0,
        },
      },
    }),
  });

  const bodyText = await res.text();
  checkQuotaResponse(res, bodyText);
  if (!res.ok) {
    console.warn('[bookie] Places searchNearby non-OK:', res.status, bodyText.slice(0, 200));
    return [];
  }

  const data = JSON.parse(bodyText) as { places?: GooglePlaceRaw[] };
  let grounds = (data.places || [])
    .map((p) => mapPlaceToGround(p, lat, lng))
    .filter((g): g is Ground => Boolean(g));

  if (sport && sport !== 'All') {
    const sp = sport.toLowerCase();
    const filtered = grounds.filter((g) => g.sportTypes.some((s) => s.toLowerCase() === sp));
    if (filtered.length > 0) grounds = filtered;
  }

  grounds.sort((a, b) => a.distanceKm - b.distanceKm);
  appCache.set(cacheKey, grounds, PLACES_CACHE_TTL_MS);
  return grounds;
}

export async function searchSportsGroundsByText(
  query: string,
  lat?: number,
  lng?: number
): Promise<Ground[]> {
  const key = SERVER_CONFIG.googleMapsApiKey;
  const trimmed = query.trim();
  if (!key || trimmed.length < 2) return [];

  const cacheKey = `places-text:${trimmed.toLowerCase()}:${lat ? lat.toFixed(2) : 'none'},${lng ? lng.toFixed(2) : 'none'}`;
  const cached = appCache.get<Ground[]>(cacheKey);
  if (cached) return cached;

  // Preserve stadium/ground/turf/court/arena/complex queries directly; otherwise bias towards sports grounds
  const hasVenueKeyword =
    /(stadium|ground|turf|court|arena|complex|sports|cricket|football|badminton|basketball|volleyball|park|field|club|academy)/i.test(
      trimmed
    );
  const textQuery = hasVenueKeyword ? trimmed : `${trimmed} sports ground stadium`;

  const payload: Record<string, unknown> = {
    textQuery,
    maxResultCount: 10,
    regionCode: 'IN',
  };

  if (typeof lat === 'number' && typeof lng === 'number') {
    payload.locationBias = {
      circle: {
        center: { latitude: lat, longitude: lng },
        radius: 50000.0,
      },
    };
  }

  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': PLACES_FIELD_MASK,
      'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
    },
    body: JSON.stringify(payload),
  });

  const bodyText = await res.text();
  checkQuotaResponse(res, bodyText);
  if (!res.ok) {
    console.warn('[bookie] Places searchText non-OK:', res.status, bodyText.slice(0, 200));
    return [];
  }

  const data = JSON.parse(bodyText) as { places?: GooglePlaceRaw[] };
  const grounds = (data.places || [])
    .map((p) => mapPlaceToGround(p, lat, lng))
    .filter((g): g is Ground => Boolean(g));

  appCache.set(cacheKey, grounds, PLACES_CACHE_TTL_MS);
  return grounds;
}

export async function fetchPlacePhotoStream(
  photoName: string
): Promise<{ contentType: string; buffer: Buffer } | null> {
  const key = SERVER_CONFIG.googleMapsApiKey;
  if (!key) return null;
  // Validate photo resource format strictly to prevent SSRF
  if (!/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(photoName)) {
    throw new HttpError(400, 'Invalid photo resource name.', 'INVALID_PHOTO');
  }

  const url = `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=800&key=${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    headers: { 'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID },
  });
  if (res.status === 429) {
    throw new HttpError(429, 'Google Maps quota exceeded.', 'GMP_QUOTA_EXCEEDED');
  }
  if (!res.ok) return null;

  const contentType = res.headers.get('content-type') || 'image/jpeg';
  const arrayBuf = await res.arrayBuffer();
  return { contentType, buffer: Buffer.from(arrayBuf) };
}
