import React, { useEffect, useMemo, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import { ChevronRight, MapPin, Star } from 'lucide-react';
import type { Ground } from '../../shared/contracts';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

interface NearbyGroundsMapProps {
  grounds: Ground[];
  userCoords: { lat: number; lng: number };
  onSelectGround: (ground: Ground) => void;
}

const MapViewportSync: React.FC<{
  groundsKey: string;
  grounds: Ground[];
  userLat: number;
  userLng: number;
}> = ({ groundsKey, grounds, userLat, userLng }) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    if (grounds.length === 0) {
      map.panTo({ lat: userLat, lng: userLng });
      map.setZoom(13);
      return;
    }
    if (grounds.length === 1) {
      map.panTo(grounds[0].coordinates);
      map.setZoom(14);
      return;
    }
    const subset = grounds.slice(0, 12);
    let north = -90;
    let south = 90;
    let east = -180;
    let west = 180;
    for (const g of subset) {
      if (g.coordinates.lat > north) north = g.coordinates.lat;
      if (g.coordinates.lat < south) south = g.coordinates.lat;
      if (g.coordinates.lng > east) east = g.coordinates.lng;
      if (g.coordinates.lng < west) west = g.coordinates.lng;
    }
    map.fitBounds({ north, south, east, west }, 48);
  }, [map, groundsKey, userLat, userLng]);

  return null;
};

export const NearbyGroundsMap: React.FC<NearbyGroundsMapProps> = ({
  grounds,
  userCoords,
  onSelectGround,
}) => {
  const [activeId, setActiveId] = useState<string | null>(null);

  const groundsKey = useMemo(
    () => grounds.map((g) => `${g.id}:${g.coordinates.lat.toFixed(3)},${g.coordinates.lng.toFixed(3)}`).join('|'),
    [grounds]
  );

  const activeGround = useMemo(
    () => grounds.find((g) => g.id === activeId) || null,
    [grounds, activeId]
  );

  if (!MAPS_API_KEY) {
    return null;
  }

  return (
    <div className="rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden shadow-xs">
      <div className="px-4 py-2.5 border-b border-[#F3F4F6] flex items-center justify-between text-xs">
        <span className="font-semibold text-[#111827] flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-[#DC354B]" />
          <span>Live Map · {grounds.length} Sports Ground{grounds.length === 1 ? '' : 's'}</span>
        </span>
        <span className="text-[11px] text-[#6B7280]">Click any pin to view &amp; book slots</span>
      </div>
      <div className="w-full h-[300px] sm:h-[340px] relative">
        <APIProvider apiKey={MAPS_API_KEY} libraries={['marker']} region="IN">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={userCoords}
            defaultZoom={12}
            gestureHandling="cooperative"
            disableDefaultUI={false}
            streetViewControl={false}
            mapTypeControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            <MapViewportSync
              groundsKey={groundsKey}
              grounds={grounds}
              userLat={userCoords.lat}
              userLng={userCoords.lng}
            />

            {/* User Location Pin */}
            <AdvancedMarker position={userCoords} title="Your Location">
              <div className="w-4 h-4 rounded-full bg-[#2563EB] border-2 border-white shadow-md ring-4 ring-[#2563EB]/25" />
            </AdvancedMarker>

            {/* Venue Pins */}
            {grounds.map((ground) => (
              <AdvancedMarker
                key={ground.id}
                position={ground.coordinates}
                title={ground.name}
                onClick={() => setActiveId(ground.id)}
              >
                <Pin
                  background={ground.isFreeCommunity ? '#2E7D5B' : '#DC354B'}
                  borderColor="#FFFFFF"
                  glyphColor="#FFFFFF"
                />
              </AdvancedMarker>
            ))}

            {activeGround && (
              <InfoWindow
                position={activeGround.coordinates}
                onCloseClick={() => setActiveId(null)}
              >
                <div className="max-w-[220px] p-1 text-left">
                  <p className="font-display text-xs font-bold text-[#111827] leading-snug">
                    {activeGround.name}
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5 line-clamp-2">
                    {activeGround.area} · {activeGround.distanceKm.toFixed(1)} km
                  </p>
                  <div className="flex items-center justify-between mt-2 text-[11px]">
                    <span className="inline-flex items-center gap-0.5 font-semibold text-[#111827]">
                      <Star className="w-3 h-3 fill-[#F59E0B] text-[#F59E0B]" />
                      {activeGround.rating.toFixed(1)}
                    </span>
                    <span className="font-bold text-[#2E7D5B]">
                      {activeGround.pricePerHour === 0
                        ? '₹0 Free'
                        : `₹${activeGround.pricePerHour}/hr Cash`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectGround(activeGround)}
                    className="mt-2 w-full inline-flex items-center justify-center gap-1 rounded-lg bg-[#DC354B] hover:bg-[#C42D41] text-white py-1.5 px-2.5 text-[11px] font-semibold cursor-pointer"
                  >
                    <span>Check Slots</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
              </InfoWindow>
            )}
          </GoogleMap>
        </APIProvider>
      </div>
    </div>
  );
};
