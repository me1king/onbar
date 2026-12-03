'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Music2, Pause, Play } from 'lucide-react';

type PlaybackState = 'starting' | 'playing' | 'paused' | 'blocked' | 'error';

export default function ChristmasMusicPlayer({ src, volume }: { src: string; volume: number }) {
    const audioRef = useRef<HTMLAudioElement>(null);
    const rampTimerRef = useRef<number | null>(null);
    const [playbackState, setPlaybackState] = useState<PlaybackState>('starting');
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
        void startPlayback();
        return () => {
            clearRamp();
            audio?.pause();
        };
    }, [clearRamp, startPlayback]);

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
    const buttonLabel = isPlaying ? 'Pause Christmas music' : 'Play Christmas music';
    const buttonText = isPlaying ? 'Pause music' : playbackState === 'error' ? 'Music unavailable' : 'Play music';
    const ButtonIcon = isPlaying ? Pause : Play;

    return (
        <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-[88]">
            <audio
                ref={audioRef}
                src={src}
                loop
                preload="none"
                onError={handleAudioError}
                aria-label="Christmas music"
            />
            <button
                type="button"
                aria-label={buttonLabel}
                title={playbackState === 'blocked' ? 'Tap to start Christmas music' : buttonLabel}
                onClick={togglePlayback}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/35 bg-[#2f8062] px-4 text-xs font-bold text-white shadow-lg transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
            >
                {playbackState === 'error'
                    ? <Music2 aria-hidden="true" className="h-4 w-4" />
                    : <ButtonIcon aria-hidden="true" className="h-4 w-4" />}
                {buttonText}
            </button>
        </div>
    );
}
