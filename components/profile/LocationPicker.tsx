'use client';

import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Polygon, Tooltip, useMapEvents, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Button } from '@/components/ui/button';
import { MapPin, Navigation, CheckCircle2, Loader2, Search, X } from 'lucide-react';
import { getCartoVoyagerTileUrl } from '@/lib/cartoMaps';
import { DeliveryArea, findDeliveryZones, getDeliveryAreaColor } from '@/lib/deliveryAreas';

// 🛡️ Fix for Leaflet default icon issues in Next.js
const fixLeafletIcons = () => {
  // @ts-expect-error - Leaflet internal property not in types
  delete L.Icon.Default.prototype._getIconUrl;
  L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-icon-2x.png',
    iconUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-icon.png',
    shadowUrl: 'https://unpkg.com/leaflet@1.7.1/dist/images/marker-shadow.png',
  });
};

interface LocationPickerProps {
    initialLat?: number;
    initialLng?: number;
    autoDetect?: boolean;
    deliveryAreas?: DeliveryArea[];
    onConfirm: (lat: number, lng: number) => void;
    onClose: () => void;
}

interface PlaceSearchResult {
    place_id: number;
    lat: string;
    lon: string;
    display_name: string;
}

function MapEvents({ onLocationSelect }: { onLocationSelect: (lat: number, lng: number) => void }) {
    useMapEvents({
        click(e) {
            onLocationSelect(e.latlng.lat, e.latlng.lng);
        },
    });
    return null;
}

function ChangeView({ center }: { center: [number, number] }) {
    const map = useMap();
    map.setView(center, map.getZoom());
    return null;
}

function getDeliveryFeeLabel(area: DeliveryArea): string {
    const fee = area.fee ?? (area.free_delivery ? 0 : null);
    if (fee === null) return 'Delivery fee not set';
    return fee === 0 ? 'Free delivery' : `Delivery fee KSh ${fee.toLocaleString()}`;
}

export default function LocationPicker({ initialLat, initialLng, autoDetect = false, deliveryAreas = [], onConfirm, onClose }: LocationPickerProps) {
    const [pos, setPos] = useState<[number, number]>(
        initialLat != null && initialLng != null ? [initialLat, initialLng] : [-1.286389, 36.817223]
    );
    const [detecting, setDetecting] = useState(false);
    const [locationMessage, setLocationMessage] = useState<string | null>(null);
    const [placeQuery, setPlaceQuery] = useState('');
    const [placeResults, setPlaceResults] = useState<PlaceSearchResult[]>([]);
    const [searchingPlaces, setSearchingPlaces] = useState(false);
    const lastPlaceSearchAt = useRef(0);
    const matchingZones = findDeliveryZones(pos[0], pos[1], deliveryAreas);

    const searchPlaces = async () => {
        const query = placeQuery.trim();
        if (query.length < 3) {
            setLocationMessage('Enter a public place, estate, or landmark with at least 3 characters.');
            return;
        }
        const wait = 1100 - (Date.now() - lastPlaceSearchAt.current);
        if (wait > 0) {
            setLocationMessage('Please wait a moment before searching again.');
            return;
        }

        lastPlaceSearchAt.current = Date.now();
        setSearchingPlaces(true);
        setPlaceResults([]);
        setLocationMessage(null);
        try {
            const url = new URL('https://nominatim.openstreetmap.org/search');
            url.searchParams.set('format', 'jsonv2');
            url.searchParams.set('limit', '5');
            url.searchParams.set('countrycodes', 'ke');
            url.searchParams.set('q', query);
            url.searchParams.set('accept-language', 'en');
            const response = await fetch(url, {
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(10000)
            });
            if (!response.ok) throw new Error('Place search is temporarily unavailable. Try again or move the pin manually.');
            const found = await response.json() as PlaceSearchResult[];
            if (!Array.isArray(found) || found.length === 0) {
                setLocationMessage('No matching places found. Try a nearby public landmark or place the pin manually.');
                return;
            }
            setPlaceResults(found);
            setLocationMessage('Choose a matching place, then check the pin on the map.');
        } catch (error) {
            setLocationMessage(error instanceof Error ? error.message : 'Place search failed. You can still place the pin manually.');
        } finally {
            setSearchingPlaces(false);
        }
    };

    const selectPlace = (result: PlaceSearchResult) => {
        const latitude = Number(result.lat);
        const longitude = Number(result.lon);
        if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
            || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
            setLocationMessage('That search result has no usable map pin. Choose another place or move the pin manually.');
            return;
        }
        setPos([latitude, longitude]);
        setPlaceQuery(result.display_name);
        setPlaceResults([]);
        setLocationMessage('Place found. Verify the exact drop-off point on the map before confirming.');
    };

    useEffect(() => {
        fixLeafletIcons();
        if (initialLat != null && initialLng != null) return;
        try {
            const saved = localStorage.getItem('ob_delivery_location');
            if (saved) {
                const parsed = JSON.parse(saved) as { lat?: number; lng?: number };
                if (
                    typeof parsed.lat === 'number' && Number.isFinite(parsed.lat) && parsed.lat >= -90 && parsed.lat <= 90 &&
                    typeof parsed.lng === 'number' && Number.isFinite(parsed.lng) && parsed.lng >= -180 && parsed.lng <= 180
                ) {
                    setPos([parsed.lat, parsed.lng]);
                }
            }
        } catch (error) {
            console.warn('Could not restore saved delivery pin:', error);
        }
    }, [initialLat, initialLng]);

    const handleDetectLocation = () => {
        if (!navigator.geolocation) {
            alert("Geolocation is not supported by your browser.");
            return;
        }

        try {
            if (localStorage.getItem('ob_location_permission_denied') === 'true') {
                setLocationMessage('Location access was previously declined. You can still place the pin manually on the map or update location access in your browser settings.');
                return;
            }
        } catch (error) {
            console.warn('Could not read saved location permission choice:', error);
        }

        setDetecting(true);
        navigator.geolocation.getCurrentPosition(
            (position) => {
                const { latitude, longitude } = position.coords;
                setPos([latitude, longitude]);
                try {
                    localStorage.setItem('ob_delivery_location', JSON.stringify({ lat: latitude, lng: longitude }));
                } catch (error) {
                    console.warn('Could not save delivery pin on this device:', error);
                }
                setLocationMessage('Location found. It is used to check free-delivery coverage and attach a delivery pin to this order.');
                setDetecting(false);
            },
            (error) => {
                console.error(error);
                if (error.code === error.PERMISSION_DENIED) {
                    try {
                        localStorage.setItem('ob_location_permission_denied', 'true');
                    } catch (storageError) {
                        console.warn('Could not save location permission choice:', storageError);
                    }
                    setLocationMessage('Location access was declined. You can place the pin manually or update access in your browser settings.');
                } else {
                    setLocationMessage('Your current location could not be detected. You can place the pin manually on the map.');
                }
                setDetecting(false);
            }
        );
    };

    useEffect(() => {
        if (autoDetect && initialLat == null && initialLng == null) {
            handleDetectLocation();
        }
        // The picker should request location once when opened from the delivery-pin button.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoDetect]);

    return (
        <div className="fixed inset-0 z-[400] flex items-center justify-center bg-white/70 backdrop-blur-xl p-0 sm:p-10 animate-in fade-in duration-300">
            <div className="max-w-5xl w-full h-[100dvh] sm:h-[80vh] bg-white rounded-none sm:rounded-[3.5rem] shadow-2xl overflow-hidden flex flex-col sm:flex-row relative border-none animate-in zoom-in-95 duration-500">

                {/* 🗺️ THE MAP */}
                <div className="min-h-[38dvh] flex-1 relative bg-slate-100 sm:min-h-0">
                    <MapContainer
                        center={pos}
                        zoom={15}
                        style={{ height: '100%', width: '100%' }}
                        zoomControl={false}
                    >
                        <TileLayer
                            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
                            url={getCartoVoyagerTileUrl()}
                        />
                        {deliveryAreas.map((area, index) => area.points.length >= 3 && (
                            <Polygon
                                key={area.id}
                                positions={area.points}
                                pathOptions={{
                                    color: getDeliveryAreaColor(index, area.color),
                                    fillColor: getDeliveryAreaColor(index, area.color),
                                    fillOpacity: 0.12,
                                    weight: 3
                                }}
                            >
                                <Tooltip sticky>{area.name} · {getDeliveryFeeLabel(area)}</Tooltip>
                            </Polygon>
                        ))}
                        <Marker position={pos} />
                        <MapEvents onLocationSelect={(lat, lng) => setPos([lat, lng])} />
                        <ChangeView center={pos} />
                    </MapContainer>

                    {/* Map Overlays */}
                    <div className="absolute top-8 left-8 z-[1000] flex flex-col gap-4">
                        <Button
                            onClick={handleDetectLocation}
                            disabled={detecting}
                            aria-label="Use my current location"
                            className="h-14 w-14 rounded-2xl bg-white text-foreground shadow-2xl hover:bg-slate-50 border-none transition-all active:scale-95"
                        >
                            {detecting ? <Loader2 className="h-6 w-6 animate-spin" /> : <Navigation className="h-6 w-6" />}
                        </Button>
                    </div>

                    <button
                        onClick={onClose}
                        className="absolute top-8 right-8 z-[1000] h-12 w-12 rounded-full bg-white/90 backdrop-blur shadow-xl flex items-center justify-center text-slate-400 hover:text-rose-500 transition-all border border-slate-100"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>

                {/* 📋 CONTROL PANEL */}
                <div className="max-h-[62dvh] w-full overflow-y-auto bg-white p-4 sm:max-h-none sm:w-[350px] sm:p-10 flex flex-col justify-between border-t sm:border-t-0 sm:border-l border-slate-100 text-left">
                    <div className="space-y-4 sm:space-y-8">
                        <div className="space-y-2">
                            <div className="flex items-center gap-3">
                                <div className="h-8 w-8 sm:h-10 sm:w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-sm"><MapPin className="h-4 w-4 sm:h-5 sm:w-5" /></div>
                                <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tighter text-foreground leading-none">Drop Point</h2>
                            </div>
                            <p className="text-slate-600 text-xs leading-relaxed mt-2">
                                We only request device location when you tap the button. If you confirm a pin, it is saved to your profile for delivery planning and shown to authorized store admins only as an approximate grouped area. You can also place the pin manually.
                            </p>
                        </div>

                        <div className="space-y-2 border-t border-slate-50 pt-4 sm:pt-6">
                            <label htmlFor="delivery-place-search" className="text-[10px] font-bold text-slate-700">
                                Search a public place or landmark
                            </label>
                            <div className="flex gap-2">
                                <input
                                    id="delivery-place-search"
                                    value={placeQuery}
                                    onChange={event => {
                                        setPlaceQuery(event.target.value);
                                        setPlaceResults([]);
                                    }}
                                    onKeyDown={event => {
                                        if (event.key === 'Enter') {
                                            event.preventDefault();
                                            void searchPlaces();
                                        }
                                    }}
                                    maxLength={200}
                                    placeholder="Estate, public building, landmark"
                                    className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 px-3 text-xs text-slate-900 outline-none focus:border-primary"
                                />
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => void searchPlaces()}
                                    disabled={searchingPlaces}
                                    aria-label="Search public places"
                                    className="h-10 shrink-0 rounded-xl px-3"
                                >
                                    {searchingPlaces ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                                </Button>
                            </div>
                            <p className="text-[9px] leading-4 text-slate-500">
                                Search is sent to OpenStreetMap. Use a public place only; apartment numbers, gate codes, phone numbers, and delivery instructions stay private and should not be searched.
                            </p>
                            {placeResults.length > 0 && (
                                <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                                    {placeResults.map(result => (
                                        <button
                                            type="button"
                                            key={result.place_id}
                                            onClick={() => selectPlace(result)}
                                            className="flex w-full items-start gap-2 border-b border-slate-100 px-3 py-2.5 text-left text-[10px] text-slate-700 last:border-0 hover:bg-emerald-50"
                                        >
                                            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                                            <span>{result.display_name}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-1 gap-4 pt-4 sm:pt-6 border-t border-slate-50">
                            <div className="space-y-1">
                                <p className="text-[7px] sm:text-[8px] font-black uppercase text-slate-400 tracking-[0.2em]">Latitude</p>
                                <p className="text-xs sm:text-sm font-mono font-bold text-foreground">{pos[0].toFixed(6)}</p>
                            </div>
                            {deliveryAreas.length > 0 && (
                                <p role="status" className={`rounded-xl border p-3 text-xs font-semibold ${
                                    matchingZones.length === 1
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                        : 'border-amber-200 bg-amber-50 text-amber-900'
                                }`}>
                                    {matchingZones.length === 1
                                        ? `${matchingZones[0].name} · ${getDeliveryFeeLabel(matchingZones[0])}`
                                        : matchingZones.length > 1
                                            ? 'This pin overlaps multiple delivery zones. The store must correct the map before a fee can be confirmed.'
                                            : 'This pin is not inside a mapped delivery zone. Move it into a colored zone to confirm the delivery fee.'}
                                </p>
                            )}
                            <div className="space-y-1">
                                <p className="text-[7px] sm:text-[8px] font-black uppercase text-slate-400 tracking-[0.2em]">Longitude</p>
                                <p className="text-xs sm:text-sm font-mono font-bold text-foreground">{pos[1].toFixed(6)}</p>
                            </div>
                        </div>

                        <div className="p-4 sm:p-5 bg-emerald-50 rounded-2xl border border-emerald-100 flex items-start gap-3 sm:gap-4">
                            <CheckCircle2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-emerald-500 shrink-0 mt-0.5" />
                            <p className="text-[8px] sm:text-[10px] font-medium text-emerald-700 leading-relaxed italic">
                                Confirming saves this delivery pin to your account. Authorized admins see only its approximate area on the customer map, not your identity or live location.
                            </p>
                        </div>
                    </div>

                    <div className="space-y-2 sm:space-y-3 pt-6 sm:pt-10">
                        {locationMessage && <p role="status" className="rounded-xl bg-secondary p-3 text-xs text-foreground">{locationMessage}</p>}
                        <Button
                            onClick={() => onConfirm(pos[0], pos[1])}
                            className="w-full h-14 sm:h-16 rounded-xl sm:rounded-2xl bg-primary text-white font-black uppercase text-[10px] sm:text-xs tracking-widest shadow-xl shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all"
                        >
                            Confirm Location
                        </Button>
                        <Button
                            onClick={onClose}
                            variant="ghost"
                            className="w-full h-10 sm:h-12 rounded-lg sm:rounded-xl text-slate-400 font-black uppercase text-[8px] sm:text-[10px] tracking-widest"
                        >
                            Cancel
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
}
