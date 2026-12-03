export const AUDIO_CONTENT_TYPES = {
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    wav: 'audio/wav'
} as const;

export type AudioExtension = keyof typeof AUDIO_CONTENT_TYPES;
export type AudioContentType = typeof AUDIO_CONTENT_TYPES[AudioExtension];

const AUDIO_TYPE_EXTENSIONS: Record<string, AudioExtension> = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/x-mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav'
};

export function getSupportedAudioFormat(fileType: string, fileName: string) {
    const typeExtension = AUDIO_TYPE_EXTENSIONS[fileType.toLowerCase()];
    const fileExtension = fileName.split('.').pop()?.toLowerCase();
    const namedExtension = Object.keys(AUDIO_CONTENT_TYPES)
        .find((extension): extension is AudioExtension => extension === fileExtension);
    const extension = typeExtension || namedExtension;

    return extension
        ? { extension, contentType: AUDIO_CONTENT_TYPES[extension] }
        : null;
}

export function hasValidAudioSignature(contentType: AudioContentType, bytes: Uint8Array) {
    if (contentType === 'audio/mpeg') {
        return bytes.length >= 3
            && (String.fromCharCode(...bytes.slice(0, 3)) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));
    }
    if (contentType === 'audio/wav') {
        return String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
            && String.fromCharCode(...bytes.slice(8, 12)) === 'WAVE';
    }
    if (contentType === 'audio/ogg') return String.fromCharCode(...bytes.slice(0, 4)) === 'OggS';
    return String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp';
}
