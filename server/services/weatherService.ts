import { getISTParts, type WeatherForecast } from '../../shared/contracts';
import { appCache, CACHE_TTL } from '../utils/cache';

function buildFallbackForecast(dateIST: string): WeatherForecast {
  const seed = dateIST.split('-').reduce((acc, part) => acc + Number(part), 0);
  const hourlyRainProbability: Record<string, number> = {};
  let maxProb = 0;
  for (let h = 6; h <= 21; h++) {
    const base = h >= 17 ? 24 : h >= 13 ? 16 : 10;
    const prob = Math.min(65, base + ((seed + h * 7) % 15));
    hourlyRainProbability[`${String(h).padStart(2, '0')}:00`] = prob;
    if (prob > maxProb) maxProb = prob;
  }
  const summary =
    maxProb >= 55
      ? 'Evening showers possible — check live ground pulse'
      : maxProb >= 30
        ? 'Partly cloudy with light passing drizzle chance'
        : 'Clear skies and great playing weather';
  return {
    dateIST,
    rainProbabilityMax: maxProb,
    hourlyRainProbability,
    summary,
    source: 'fallback',
    fetchedAt: getISTParts().timestampIST,
  };
}

export async function getWeatherForecastForDate(
  lat: number,
  lng: number,
  dateIST: string
): Promise<WeatherForecast> {
  const cacheKey = `weather:${lat.toFixed(3)}:${lng.toFixed(3)}:${dateIST}`;
  const cached = appCache.get<WeatherForecast>(cacheKey);
  if (cached) {
    return cached;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', String(lat));
    url.searchParams.set('longitude', String(lng));
    url.searchParams.set('hourly', 'precipitation_probability');
    url.searchParams.set('timezone', 'Asia/Kolkata');
    url.searchParams.set('forecast_days', '7');

    const res = await fetch(url.toString(), { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      hourly?: { time?: string[]; precipitation_probability?: number[] };
    };
    const times = data.hourly?.time || [];
    const probs = data.hourly?.precipitation_probability || [];
    const hourlyRainProbability: Record<string, number> = {};
    let maxProb = 0;

    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (!t || !t.startsWith(`${dateIST}T`)) continue;
      const hhmm = t.slice(11, 16);
      const hourNum = Number(hhmm.slice(0, 2));
      if (hourNum < 6 || hourNum > 21) continue;
      const p = Number.isFinite(probs[i]) ? Math.max(0, Math.min(100, Math.round(probs[i]))) : 0;
      hourlyRainProbability[hhmm] = p;
      if (p > maxProb) maxProb = p;
    }

    if (Object.keys(hourlyRainProbability).length === 0) {
      const fallback = buildFallbackForecast(dateIST);
      appCache.set(cacheKey, fallback, CACHE_TTL.WEATHER_MS);
      return fallback;
    }

    const summary =
      maxProb >= 60
        ? 'High rain chance — covered courts recommended'
        : maxProb >= 30
          ? 'Mild rain chance — check turf pulse before travel'
          : 'Dry & clear — ideal outdoor match conditions';

    const forecast: WeatherForecast = {
      dateIST,
      rainProbabilityMax: maxProb,
      hourlyRainProbability,
      summary,
      source: 'open-meteo',
      fetchedAt: getISTParts().timestampIST,
    };
    appCache.set(cacheKey, forecast, CACHE_TTL.WEATHER_MS);
    return forecast;
  } catch {
    const fallback = buildFallbackForecast(dateIST);
    appCache.set(cacheKey, fallback, CACHE_TTL.WEATHER_MS);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
