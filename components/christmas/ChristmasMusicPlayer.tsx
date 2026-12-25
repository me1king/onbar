'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Music2, Pause, Play } from 'lucide-react';

type PlaybackState = 'playing' | 'paused' | 'blocked' | 'error';

export default function ChristmasMusicPlayer({ src, volume }: { src: string; volume: number }) {
    const audioRef = useRef<HTMLAudioElement>(null);
    const rampTimerRef = useRef<number | null>(null);
    const [playbackState, setPlaybackState] = useState<PlaybackState>('paused');
    const [expanded, setExpanded] = useState(false);
    const targetVolume = Math.min(0.7, Math.max(0.1, volume));

    const clearRamp = useCallback(() => {
        if (rampTimerRef.current !== null) {
            window.clearInterval(rampTimerRef.current);
            rampTimerRef.current = null;
        }
    }, []);

    const startPlayback = useCallback(async () => {
        const audio = audioRef.current;
        if (!audio) return;
        clearRamp();
        audio.volume = 0;
        try {
            await audio.play();
            setPlaybackState('playing');
            const rampStartedAt = performance.now();
            rampTimerRef.current = window.setInterval(() => {
                if (audio.paused) {
                    clearRamp();
                    return;
                }
                const progress = Math.min(1, (performance.now() - rampStartedAt) / 5000);
                audio.volume = targetVolume * progress;
                if (progress === 1) clearRamp();
            }, 100);
        } catch (error) {
            const blocked = error instanceof DOMException && error.name === 'NotAllowedError';
            setPlaybackState(blocked ? 'blocked' : 'error');
            if (!blocked) console.error('[ChristmasMusic] Could not play the Christmas track:', error);
        }
    }, [clearRamp, targetVolume]);

    useEffect(() => {
        const audio = audioRef.current;
        return () => {
            clearRamp();
            audio?.pause();
        };
    }, [clearRamp]);

    const togglePlayback = () => {
        const audio = audioRef.current;
        if (!audio) return;
        if (!audio.paused) {
            audio.pause();
            clearRamp();
            setPlaybackState('paused');
            return;
        }
        void startPlayback();
    };

    const handleAudioError = () => {
        setPlaybackState('error');
        console.error('[ChristmasMusic] The Christmas track could not be loaded.');
    };

    const isPlaying = playbackState === 'playing';
    const buttonText = isPlaying ? 'Pause music' : playbackState === 'error' ? 'Try again' : 'Play music';
    const ButtonIcon = isPlaying ? Pause : Play;

    return (
        <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-[88]">
            <audio
                ref={audioRef}
                src={src}
                loop
                preload="none"
                onError={handleAudioError}
                aria-label="Christmas music"
            />
            {expanded ? (
                <section
                    aria-label="Find Your Pour Christmas music"
                    className="w-[min(20rem,calc(100vw-2rem))] origin-bottom-left animate-[christmas-music-expand_220ms_ease-out] rounded-2xl border border-white/30 bg-[#18533f] p-4 text-white shadow-xl"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <p className="text-sm font-black">A little festive soundtrack</p>
                            <p className="mt-1 text-xs text-white/75">Find Your Pour Christmas music</p>
                        </div>
                        <button
                            type="button"
                            aria-label="Collapse music player"
                            onClick={() => setExpanded(false)}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/80 transition hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
                        >
                            <ChevronDown aria-hidden="true" className="h-5 w-5" />
                        </button>
                    </div>
                    <button
                        type="button"
                        aria-label={isPlaying ? 'Pause Christmas music' : 'Play Christmas music'}
                        onClick={togglePlayback}
                        className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 text-sm font-bold transition hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
                    >
                        {playbackState === 'error'
                            ? <Music2 aria-hidden="true" className="h-4 w-4" />
                            : <ButtonIcon aria-hidden="true" className="h-4 w-4" />}
                        {buttonText}
                    </button>
                    {playbackState === 'blocked' && (
                        <p className="mt-2 text-xs text-white/75" role="status">Tap Play to allow music in your browser.</p>
                    )}
                    {playbackState === 'error' && (
                        <p className="mt-2 text-xs text-rose-100" role="alert">The track could not be loaded. Please try again later.</p>
                    )}
                </section>
            ) : (
                <button
                    type="button"
                    aria-label="Open Christmas music player"
                    aria-expanded={false}
                    title="Christmas music"
                    onClick={() => setExpanded(true)}
                    className={`grid h-12 w-12 place-items-center rounded-full border border-white/35 bg-[#2f8062] text-white shadow-lg transition hover:scale-105 hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${isPlaying ? 'ring-2 ring-amber-300 ring-offset-2 ring-offset-transparent' : ''}`}
                >
                    <Music2 aria-hidden="true" className="h-5 w-5" />
                </button>
            )}
            <style jsx>{`
                @keyframes christmas-music-expand {
                    from { opacity: 0; transform: scale(0.7); }
                    to { opacity: 1; transform: scale(1); }
                }
            `}</style>
        </div>
    );
}
