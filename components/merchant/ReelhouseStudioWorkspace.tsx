'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  ArrowLeft,
  Check,
  Clapperboard,
  Download,
  ImagePlus,
  LoaderCircle,
  Music2,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Send,
  Shuffle,
  Trash2,
  Upload,
  Video,
  ListPlus
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';

type Asset = {
  id: string;
  asset_type: 'image' | 'video' | 'audio';
  file_name: string;
  mime_type: string;
  size_bytes: number;
  duration_seconds: number | null;
  url: string;
};

type ProjectData = {
  aspectRatio: '9:16' | '1:1' | '16:9';
  clips: ReelClip[];
  caption: string;
  soundtrackAssetId: string | null;
  soundtrackVolume: number;
  renderedAssetId: string | null;
};

type ReelClip = {
  assetId: string;
  duration: number;
  trimStart?: number;
  caption?: string;
  filter?: string;
  transition?: string;
  motion?: string;
  speed?: number;
  brightness?: number;
  contrast?: number;
  saturation?: number;
};

type Project = { id: string; name: string; project_data: ProjectData; updated_at: string };
type ReelPost = {
  id: string;
  project_id: string;
  title: string;
  caption: string;
  hashtags: string;
  platforms: string[];
  scheduled_at: string | null;
  status: string;
  review_note: string | null;
  metrics: { attributedOrders: number; attributedSalesKsh: number };
};
type Brand = {
  brand_name: string;
  accent_color: string;
  watermark_position: string;
  logo_asset_id: string | null;
  end_card: string;
  default_hashtags: string;
  shop_url: string;
};
type StudioData = {
  application: { id: string; businessName: string };
  role: 'owner' | 'manager';
  assets: Asset[];
  projects: Project[];
  posts: ReelPost[];
  brand: Brand;
  analytics: { orderAttributionAvailable: boolean; socialMetricsAvailable: false; note: string };
  platformIntegrations: Array<{ id: string; label: string; connected: boolean }>;
};

const emptyProject = (): ProjectData => ({
  aspectRatio: '9:16',
  clips: [],
  caption: '',
  soundtrackAssetId: null,
  soundtrackVolume: 0.25,
  renderedAssetId: null
});

const reelTemplates = [
  { name: 'Warm promo', filter: 'warm', transition: 'fade', motion: 'zoom-in', caption: 'A little something worth sharing.' },
  { name: 'Night out', filter: 'vivid', transition: 'dissolve', motion: 'pulse', caption: 'Make tonight a good one.' },
  { name: 'Clean showcase', filter: 'none', transition: 'cut', motion: 'pan-left', caption: 'Take a closer look.' },
  { name: 'Cool mood', filter: 'cool', transition: 'slide', motion: 'zoom-out', caption: 'Your next favourite moment.' }
] as const;
const filterOptions = ['none', 'warm', 'cool', 'mono', 'vivid', 'fade'] as const;
const transitionOptions = ['cut', 'fade', 'dissolve', 'slide', 'zoom', 'wipe'] as const;
const motionOptions = ['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pulse'] as const;

const tabLabels = ['Editor', 'Media catalog', 'Publishing queue', 'Brand kit', 'Analytics'] as const;
type Tab = typeof tabLabels[number];

function bytesLabel(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function prettyStatus(status: string) {
  return status.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function drawCover(context: CanvasRenderingContext2D, source: CanvasImageSource, width: number, height: number) {
  const media = source as CanvasImageSource & { videoWidth?: number; videoHeight?: number; naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
  const sourceWidth = media.videoWidth || media.naturalWidth || media.width || width;
  const sourceHeight = media.videoHeight || media.naturalHeight || media.height || height;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  context.drawImage(source, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
}

export default function ReelhouseStudioWorkspace({ adminMode = false, applicationId: requestedApplicationId }: {
  adminMode?: boolean;
  applicationId?: string;
}) {
  const [token, setToken] = useState('');
  const [applicationId, setApplicationId] = useState('');
  const [data, setData] = useState<StudioData | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('Editor');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [projectName, setProjectName] = useState('Untitled reel');
  const [projectData, setProjectDataState] = useState<ProjectData>(emptyProject);
  const projectDataRef = useRef(projectData);
  const undoHistory = useRef<ProjectData[]>([]);
  const redoHistory = useRef<ProjectData[]>([]);
  const [variationCount, setVariationCount] = useState('3');
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [clipDuration, setClipDuration] = useState('4');
  const [postTitle, setPostTitle] = useState('');
  const [postCaption, setPostCaption] = useState('');
  const [postHashtags, setPostHashtags] = useState('');
  const [platforms, setPlatforms] = useState<string[]>(['instagram']);
  const [scheduleAt, setScheduleAt] = useState('');
  const [brand, setBrand] = useState<Brand | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const projectVideo = useMemo(() => data?.assets.find(asset => asset.id === projectData.renderedAssetId) || null, [data?.assets, projectData.renderedAssetId]);

  const setProjectData = (update: ProjectData | ((current: ProjectData) => ProjectData)) => {
    const current = projectDataRef.current;
    const next = typeof update === 'function' ? update(current) : update;
    if (JSON.stringify(current) !== JSON.stringify(next)) {
      undoHistory.current = [...undoHistory.current.slice(-29), current];
      redoHistory.current = [];
      projectDataRef.current = next;
      setProjectDataState(next);
    }
  };

  const replaceProjectData = (next: ProjectData) => {
    undoHistory.current = [];
    redoHistory.current = [];
    projectDataRef.current = next;
    setProjectDataState(next);
  };

  const undoProjectEdit = useCallback(() => {
    const previous = undoHistory.current.pop();
    if (!previous) return;
    redoHistory.current.push(projectDataRef.current);
    projectDataRef.current = previous;
    setProjectDataState(previous);
  }, []);

  const redoProjectEdit = useCallback(() => {
    const next = redoHistory.current.pop();
    if (!next) return;
    undoHistory.current.push(projectDataRef.current);
    projectDataRef.current = next;
    setProjectDataState(next);
  }, []);

  const staffPinForMutation = () => {
    if (data?.role !== 'manager') return '';
    const pin = window.prompt('Enter your six-digit merchant staff PIN to confirm this change:');
    if (pin === null) return null;
    if (!/^\d{6}$/.test(pin)) {
      setError('Enter your six-digit staff PIN before changing Reelhouse data.');
      return null;
    }
    return pin;
  };

  const loadStudio = useCallback(async (accessToken: string, id: string) => {
    const response = await fetch(`/api/merchant/reel-studio?applicationId=${encodeURIComponent(id)}`, {
      headers: adminMode ? {} : { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as StudioData & { error?: string };
    if (!response.ok) throw new Error(result.error || 'Reelhouse could not be loaded.');
    setData(result);
    setBrand(result.brand);
    if (result.assets.length) {
      setSelectedAssetId(current => current || result.assets.find(asset => asset.asset_type !== 'audio')?.id || result.assets[0].id);
    }
  }, [adminMode]);

  const reload = useCallback(async () => {
    if ((!token && !adminMode) || !applicationId) return;
    setLoading(true);
    setError('');
    try {
      await loadStudio(token, applicationId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Reelhouse could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [adminMode, applicationId, loadStudio, token]);

  useEffect(() => {
    let active = true;
    const id = requestedApplicationId || new URLSearchParams(window.location.search).get('applicationId') || '';
    setApplicationId(id);
    if (adminMode) {
      if (!id) {
        setError('Choose an approved business to open Reelhouse.');
        setLoading(false);
        return () => { active = false; };
      }
      void loadStudio('', id).catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : 'Reelhouse could not be loaded.');
      }).finally(() => {
        if (active) setLoading(false);
      });
      return () => { active = false; };
    }
    if (!supabase) {
      setError('Merchant sign-in is unavailable. Open Reelhouse from the admin dashboard.');
      setLoading(false);
      return () => { active = false; };
    }
    supabase.auth.getSession().then(({ data: sessionData, error: sessionError }) => {
      if (!active) return;
      if (sessionError) {
        setError('Your sign-in session could not be checked. Sign in again from the merchant workspace.');
        setLoading(false);
        return;
      }
      const accessToken = sessionData.session?.access_token || '';
      setToken(accessToken);
      if (!accessToken) {
        setError('Sign in from the merchant workspace to use Reelhouse.');
        setLoading(false);
      } else if (!id) {
        setError('Choose an approved business from the merchant workspace to open Reelhouse.');
        setLoading(false);
      } else {
        void loadStudio(accessToken, id).catch(cause => {
          if (active) setError(cause instanceof Error ? cause.message : 'Reelhouse could not be loaded.');
        }).finally(() => {
          if (active) setLoading(false);
        });
      }
    }).catch(() => {
      if (!active) return;
      setError('Your sign-in session could not be checked. Sign in again from the merchant workspace.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [adminMode, loadStudio, requestedApplicationId]);

  useEffect(() => {
    const handleEditorShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || activeTab !== 'Editor') return;
      const target = event.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redoProjectEdit();
        else undoProjectEdit();
      } else if (event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redoProjectEdit();
      }
    };
    window.addEventListener('keydown', handleEditorShortcut);
    return () => window.removeEventListener('keydown', handleEditorShortcut);
  }, [activeTab, redoProjectEdit, undoProjectEdit]);

  const saveProject = async () => {
    if ((!token && !adminMode) || !applicationId) return;
    const staffPin = staffPinForMutation();
    if (staffPin === null) return;
    setWorking('save-project');
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/reel-studio', {
        method: 'POST',
        headers: { ...(adminMode ? {} : { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_project', applicationId, projectId: activeProjectId || null, name: projectName, projectData, staffPin })
      });
      const result = await response.json() as { project?: Project; error?: string };
      if (!response.ok || !result.project) throw new Error(result.error || 'Reel project could not be saved.');
      setActiveProjectId(result.project.id);
      setData(current => current ? {
        ...current,
        projects: [result.project!, ...current.projects.filter(project => project.id !== result.project!.id)]
      } : current);
      setMessage('Project saved to your merchant account.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Reel project could not be saved.');
    } finally {
      setWorking('');
    }
  };

  const addClip = () => {
    const asset = data?.assets.find(item => item.id === selectedAssetId);
    if (!asset || asset.asset_type === 'audio') return;
    const duration = Number(clipDuration);
    if (!Number.isFinite(duration) || duration < 0.5 || duration > 30) {
      setError('Clip duration must be between 0.5 and 30 seconds.');
      return;
    }
    setProjectData(current => ({
      ...current,
      renderedAssetId: null,
      clips: [...current.clips, {
        assetId: asset.id,
        duration,
        filter: 'none',
        transition: 'cut',
        motion: asset.asset_type === 'image' ? 'zoom-in' : 'none',
        speed: 1,
        brightness: 1,
        contrast: 1,
        saturation: 1
      }]
    }));
    setMessage(`${asset.file_name} added to the timeline.`);
    setError('');
  };

  const updateClip = (index: number, patch: Partial<ReelClip>) => {
    setProjectData(current => ({
      ...current,
      renderedAssetId: null,
      clips: current.clips.map((clip, clipIndex) => clipIndex === index ? { ...clip, ...patch } : clip)
    }));
  };

  const applyTemplate = (template: typeof reelTemplates[number]) => {
    if (!projectData.clips.length) {
      setError('Add at least one clip before applying a reel template.');
      return;
    }
    setProjectData(current => ({
      ...current,
      caption: template.caption,
      renderedAssetId: null,
      clips: current.clips.map(clip => ({
        ...clip,
        filter: template.filter,
        transition: template.transition,
        motion: template.motion
      }))
    }));
    setMessage(`${template.name} template applied. Edit any clip or caption before exporting.`);
    setError('');
  };

  const generateVariations = async () => {
    if (!data || (!token && !adminMode) || !applicationId) return;
    const count = Number(variationCount);
    if (!Number.isInteger(count) || count < 2 || count > 10) {
      setError('Generate between 2 and 10 variations at a time.');
      return;
    }
    const currentAssetIds = projectData.clips.map(clip => clip.assetId);
    const candidates = currentAssetIds.length >= 2
      ? [...new Set(currentAssetIds)]
      : data.assets.filter(asset => asset.asset_type !== 'audio').slice(0, 20).map(asset => asset.id);
    if (candidates.length < 2) {
      setError('Upload at least two images or videos to create variations.');
      return;
    }
    const staffPin = staffPinForMutation();
    if (staffPin === null) return;
    setWorking('variations');
    setError('');
    setMessage('');
    const created: Project[] = [];
    try {
      for (let index = 0; index < count; index += 1) {
        const shuffled = [...candidates];
        for (let cursor = shuffled.length - 1; cursor > 0; cursor -= 1) {
          const swap = Math.floor(Math.random() * (cursor + 1));
          [shuffled[cursor], shuffled[swap]] = [shuffled[swap], shuffled[cursor]];
        }
        const template = reelTemplates[index % reelTemplates.length];
        const clips = shuffled.slice(0, Math.min(6, shuffled.length)).map((assetId, clipIndex) => {
          const asset = data.assets.find(item => item.id === assetId);
          return {
            assetId,
            duration: asset?.asset_type === 'video' && asset.duration_seconds
              ? Math.min(6, Math.max(0.5, asset.duration_seconds))
              : 2.5,
            filter: (index + clipIndex) % 2 === 0 ? template.filter : 'none',
            transition: template.transition,
            motion: asset?.asset_type === 'image' ? template.motion : 'none',
            speed: 1,
            brightness: 1,
            contrast: 1,
            saturation: 1
          };
        });
        const variationData: ProjectData = {
          ...emptyProject(),
          aspectRatio: projectData.aspectRatio,
          soundtrackAssetId: data.assets.some(asset => asset.id === projectData.soundtrackAssetId && asset.asset_type === 'audio')
            ? projectData.soundtrackAssetId
            : null,
          soundtrackVolume: projectData.soundtrackVolume,
          caption: template.caption,
          clips
        };
        const response = await fetch('/api/merchant/reel-studio', {
          method: 'POST',
          headers: { ...(adminMode ? {} : { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save_project',
            applicationId,
            projectId: null,
            name: `${projectName.trim().slice(0, 130) || 'Reel'} · Variation ${index + 1}`,
            projectData: variationData,
            staffPin
          })
        });
        const result = await response.json() as { project?: Project; error?: string };
        if (!response.ok || !result.project) {
          throw new Error(result.error || `Variation ${index + 1} could not be saved.`);
        }
        created.push(result.project);
      }
      setData(current => current ? {
        ...current,
        projects: [...created.reverse(), ...current.projects]
      } : current);
      setMessage(`${created.length} variation projects saved. Open each one to review and export; none were automatically scheduled or published.`);
    } catch (cause) {
      setData(current => current ? { ...current, projects: [...created.reverse(), ...current.projects] } : current);
      setError(`${cause instanceof Error ? cause.message : 'Reel variations could not be created.'}${created.length ? ` ${created.length} project${created.length === 1 ? '' : 's'} were saved before the error.` : ''}`);
    } finally {
      setWorking('');
    }
  };

  const exportReel = async () => {
    const currentData = data;
    if (!currentData || !projectData.clips.length) {
      setError('Add at least one image or video clip before exporting.');
      return;
    }
    const totalDuration = projectData.clips.reduce((total, clip) => total + clip.duration, 0);
    if (totalDuration > 120) {
      setError('Browser export is limited to 120 seconds per reel.');
      return;
    }
    if (!('MediaRecorder' in window) || !HTMLCanvasElement.prototype.captureStream) {
      setError('This browser does not support video export. Try a current desktop browser.');
      return;
    }
    const staffPin = staffPinForMutation();
    if (staffPin === null) return;
    setExporting(true);
    setError('');
    setMessage('');
    let audioContext: AudioContext | null = null;
    let audioElement: HTMLAudioElement | null = null;
    let stream: MediaStream | null = null;
    let recorder: MediaRecorder | null = null;
    let recorderError: Error | null = null;
    try {
      const canvas = document.createElement('canvas');
      const [ratioWidth, ratioHeight] = projectData.aspectRatio.split(':').map(Number);
      const width = ratioWidth === ratioHeight ? 720 : ratioWidth > ratioHeight ? 1280 : 720;
      const height = Math.round(width * ratioHeight / ratioWidth);
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('The browser could not start the video renderer.');
      context.fillStyle = '#09090b';
      context.fillRect(0, 0, width, height);
      stream = canvas.captureStream(30);

      const soundtrack = currentData.assets.find(asset => asset.id === projectData.soundtrackAssetId && asset.asset_type === 'audio');
      if (soundtrack) {
        audioElement = new Audio();
        audioElement.crossOrigin = 'anonymous';
        audioElement.src = soundtrack.url;
        audioElement.loop = true;
        audioElement.volume = Math.min(1, Math.max(0, projectData.soundtrackVolume));
        audioContext = new AudioContext();
        const source = audioContext.createMediaElementSource(audioElement);
        const destination = audioContext.createMediaStreamDestination();
        source.connect(destination);
        source.connect(audioContext.destination);
        destination.stream.getAudioTracks().forEach(track => stream?.addTrack(track));
        await audioContext.resume();
        await audioElement.play();
      }

      const preferredMime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
      if (!preferredMime) throw new Error('This browser cannot encode a WebM video file.');
      const activeRecorder = new MediaRecorder(stream, { mimeType: preferredMime });
      recorder = activeRecorder;
      const chunks: BlobPart[] = [];
      activeRecorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>(resolve => {
        activeRecorder.onstop = () => resolve();
        activeRecorder.onerror = () => { recorderError = new Error('The browser failed while encoding the reel.'); };
      });
      activeRecorder.start(250);

      const logo = brand?.logo_asset_id ? currentData.assets.find(asset => asset.id === brand.logo_asset_id) : null;
      const logoImage = logo ? new window.Image() : null;
      if (logoImage && logo) {
        logoImage.crossOrigin = 'anonymous';
        logoImage.src = logo.url;
        await logoImage.decode();
      }

      for (const clip of projectData.clips) {
        const asset = currentData.assets.find(item => item.id === clip.assetId);
        if (!asset) throw new Error('A timeline clip is no longer in the media catalog.');
        let source: HTMLImageElement | HTMLVideoElement;
        if (asset.asset_type === 'image') {
          const image = new window.Image();
          image.crossOrigin = 'anonymous';
          image.src = asset.url;
          await image.decode();
          source = image;
        } else {
          const video = document.createElement('video');
          video.crossOrigin = 'anonymous';
          video.muted = true;
          video.playsInline = true;
          video.src = asset.url;
          await new Promise<void>((resolve, reject) => {
            video.onloadedmetadata = () => resolve();
            video.onerror = () => reject(new Error(`Could not load ${asset.file_name} for export.`));
          });
          video.currentTime = Math.min(clip.trimStart || 0, Math.max(0, video.duration - 0.1));
          await new Promise<void>(resolve => {
            if (video.readyState >= 2) resolve();
            else video.onseeked = () => resolve();
          });
          video.playbackRate = clip.speed || 1;
          await video.play();
          source = video;
        }

        const startedAt = performance.now();
        await new Promise<void>((resolve, reject) => {
          const render = (now: number) => {
            try {
              const elapsed = (now - startedAt) / 1000;
              const progress = Math.min(1, elapsed / clip.duration);
              const entranceDuration = Math.min(0.4, clip.duration * 0.25);
              const entrance = Math.min(1, elapsed / entranceDuration);
              const transition = clip.transition || 'cut';
              const filter = ({
                warm: 'sepia(.25) saturate(1.15)',
                cool: 'hue-rotate(10deg) saturate(1.1)',
                mono: 'grayscale(1)',
                vivid: 'saturate(1.5) contrast(1.05)',
                fade: 'contrast(.85) saturate(.8)'
              } as Record<string, string>)[clip.filter || 'none'] || '';
              let scale = 1;
              let offsetX = 0;
              if (clip.motion === 'zoom-in') scale = 1 + 0.08 * progress;
              else if (clip.motion === 'zoom-out') scale = 1.08 - 0.08 * progress;
              else if (clip.motion === 'pulse') scale = 1 + 0.035 * Math.sin(progress * Math.PI * 4);
              else if (clip.motion === 'pan-left') {
                scale = 1.1;
                offsetX = (0.5 - progress) * width * 0.1;
              } else if (clip.motion === 'pan-right') {
                scale = 1.1;
                offsetX = (progress - 0.5) * width * 0.1;
              }
              const transitionAlpha = ['fade', 'dissolve'].includes(transition) ? entrance : 1;
              context.filter = 'none';
              context.globalAlpha = 1;
              context.fillStyle = '#09090b';
              context.fillRect(0, 0, width, height);
              context.save();
              if (transition === 'wipe') {
                context.beginPath();
                context.rect(0, 0, width * entrance, height);
                context.clip();
              }
              context.globalAlpha = transitionAlpha;
              context.filter = `${filter} brightness(${clip.brightness ?? 1}) contrast(${clip.contrast ?? 1}) saturate(${clip.saturation ?? 1})`;
              if (transition === 'slide') offsetX += (1 - entrance) * width * 0.15;
              if (transition === 'zoom') scale *= 0.9 + 0.1 * entrance;
              context.translate(width / 2 + offsetX, height / 2);
              context.scale(scale, scale);
              context.translate(-width / 2, -height / 2);
              drawCover(context, source, width, height);
              context.restore();
              context.filter = 'none';
              if (logoImage && brand?.watermark_position !== 'off') {
                const logoWidth = width * 0.18;
                const logoHeight = logoWidth * (logoImage.naturalHeight / logoImage.naturalWidth);
                const position = brand?.watermark_position || 'top-right';
                const logoX = position.endsWith('left') ? 24 : width - logoWidth - 24;
                const logoY = position.startsWith('bottom') ? height - logoHeight - 24 : 24;
                context.globalAlpha = 0.9;
                context.drawImage(logoImage, logoX, logoY, logoWidth, logoHeight);
                context.globalAlpha = 1;
              }
              const caption = clip.caption || projectData.caption;
              if (caption) {
                context.font = `700 ${Math.round(width * 0.045)}px system-ui, sans-serif`;
                context.textAlign = 'center';
                context.textBaseline = 'middle';
                const lines = caption.match(/.{1,28}(?:\s|$)/g) || [caption];
                const visibleLines = lines.slice(0, 3).map(line => line.trim());
                const lineHeight = Math.round(width * 0.06);
                const blockHeight = visibleLines.length * lineHeight + 28;
                context.fillStyle = 'rgba(0,0,0,.62)';
                context.fillRect(24, height * 0.72, width - 48, blockHeight);
                context.fillStyle = brand?.accent_color || '#FFD23F';
                visibleLines.forEach((line, index) => context.fillText(line, width / 2, height * 0.72 + 18 + lineHeight * (index + 0.5), width - 64));
              }
              if (elapsed < clip.duration) requestAnimationFrame(render);
              else {
                if (source instanceof HTMLVideoElement) source.pause();
                resolve();
              }
            } catch (cause) {
              reject(cause);
            }
          };
          requestAnimationFrame(render);
        });
      }

      if (brand?.end_card.trim()) {
        context.fillStyle = '#09090b';
        context.fillRect(0, 0, width, height);
        context.fillStyle = brand.accent_color;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.font = `800 ${Math.round(width * 0.065)}px system-ui, sans-serif`;
        const lines = brand.end_card.match(/.{1,24}(?:\s|$)/g) || [brand.end_card];
        lines.slice(0, 4).forEach((line, index, visible) => {
          context.fillText(line.trim(), width / 2, height / 2 + (index - (visible.length - 1) / 2) * width * 0.09, width - 48);
        });
        if (brand.shop_url) {
          context.fillStyle = '#ffffff';
          context.font = `500 ${Math.round(width * 0.026)}px system-ui, sans-serif`;
          context.fillText(brand.shop_url, width / 2, height * 0.76, width - 48);
        }
        await new Promise(resolve => window.setTimeout(resolve, 2000));
      }

      activeRecorder.stop();
      await stopped;
      if (recorderError) throw recorderError;
      const blob = new Blob(chunks, { type: 'video/webm' });
      const file = new File([blob], `${projectName.trim().replace(/[^\p{L}\p{N}._-]+/gu, '-') || 'reel'}.webm`, { type: 'video/webm' });
      const form = new FormData();
      form.append('applicationId', applicationId);
      form.append('file', file);
      if (staffPin) form.append('staffPin', staffPin);
      const response = await fetch('/api/merchant/reel-studio/assets', {
        method: 'POST',
        headers: adminMode ? {} : { Authorization: `Bearer ${token}` },
        body: form
      });
      const result = await response.json() as { asset?: Asset; error?: string };
      if (!response.ok || !result.asset) throw new Error(result.error || 'Exported video could not be added to your media catalog.');
      setData(current => current ? { ...current, assets: [result.asset!, ...current.assets] } : current);
      const exportedProjectData = { ...projectData, renderedAssetId: result.asset.id };
      setProjectData(exportedProjectData);
      const saveResponse = await fetch('/api/merchant/reel-studio', {
        method: 'POST',
        headers: { ...(adminMode ? {} : { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_project',
          applicationId,
          projectId: activeProjectId || null,
          name: projectName,
          projectData: exportedProjectData,
          staffPin
        })
      });
      const saved = await saveResponse.json() as { project?: Project; error?: string };
      if (!saveResponse.ok || !saved.project) {
        throw new Error(`The video was exported to your catalog, but the project link could not be saved: ${saved.error || 'save failed'}`);
      }
      setActiveProjectId(saved.project.id);
      setData(current => current ? {
        ...current,
        projects: [saved.project!, ...current.projects.filter(project => project.id !== saved.project!.id)]
      } : current);
      setMessage('Reel exported as WebM, saved privately, and attached to the saved project.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The reel could not be exported.');
    } finally {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      audioElement?.pause();
      if (audioContext && audioContext.state !== 'closed') await audioContext.close();
      stream?.getTracks().forEach(track => track.stop());
      setExporting(false);
    }
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files || (!token && !adminMode) || !applicationId) return;
    const fileList = Array.from(files);
    for (const file of fileList) {
      const staffPin = staffPinForMutation();
      if (staffPin === null) break;
      setWorking(`upload:${file.name}`);
      setError('');
      setMessage('');
      try {
        const form = new FormData();
        form.append('applicationId', applicationId);
        form.append('file', file);
        if (staffPin) form.append('staffPin', staffPin);
        const response = await fetch('/api/merchant/reel-studio/assets', {
          method: 'POST',
          headers: adminMode ? {} : { Authorization: `Bearer ${token}` },
          body: form
        });
        const result = await response.json() as { asset?: Asset; error?: string };
        if (!response.ok || !result.asset) throw new Error(result.error || `${file.name} could not be uploaded.`);
        setData(current => current ? { ...current, assets: [result.asset!, ...current.assets] } : current);
        setSelectedAssetId(result.asset.id);
        setMessage(`${file.name} uploaded to your private merchant catalog.`);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : `${file.name} could not be uploaded.`);
        break;
      } finally {
        setWorking('');
      }
    }
    if (uploadInput.current) uploadInput.current.value = '';
  };

  const deleteAsset = async (asset: Asset) => {
    if ((!token && !adminMode) || !applicationId || !window.confirm(`Permanently remove ${asset.file_name} from your private catalog?`)) return;
    const staffPin = staffPinForMutation();
    if (staffPin === null) return;
    setWorking(`delete:${asset.id}`);
    setError('');
    setMessage('');
    try {
      const response = await fetch(`/api/merchant/reel-studio?applicationId=${encodeURIComponent(applicationId)}&assetId=${encodeURIComponent(asset.id)}&staffPin=${encodeURIComponent(staffPin)}`, {
        method: 'DELETE',
        headers: adminMode ? {} : { Authorization: `Bearer ${token}` }
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Media asset could not be deleted.');
      setData(current => current ? { ...current, assets: current.assets.filter(item => item.id !== asset.id) } : current);
      if (selectedAssetId === asset.id) setSelectedAssetId('');
      setMessage('Media asset removed from your private catalog.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Media asset could not be deleted.');
    } finally {
      setWorking('');
    }
  };

  const saveBrand = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!brand || (!token && !adminMode) || !applicationId) return;
    const staffPin = staffPinForMutation();
    if (staffPin === null) return;
    setWorking('save-brand');
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/reel-studio', {
        method: 'POST',
        headers: { ...(adminMode ? {} : { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_brand', applicationId, staffPin, brand: {
          brandName: brand.brand_name,
          accentColor: brand.accent_color,
          watermarkPosition: brand.watermark_position,
          logoAssetId: brand.logo_asset_id,
          endCard: brand.end_card,
          defaultHashtags: brand.default_hashtags,
          shopUrl: brand.shop_url
        } })
      });
      const result = await response.json() as { brand?: Brand; error?: string };
      if (!response.ok || !result.brand) throw new Error(result.error || 'Brand settings could not be saved.');
      setBrand(result.brand);
      setMessage('Brand kit saved for this business.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Brand settings could not be saved.');
    } finally {
      setWorking('');
    }
  };

  const savePostDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!data || !activeProjectId || (!token && !adminMode)) {
      setError('Save your reel project before adding it to the publishing queue.');
      return;
    }
    const staffPin = staffPinForMutation();
    if (staffPin === null) return;
    setWorking('save-post');
    setError('');
    setMessage('');
    try {
      const scheduledAt = scheduleAt ? new Date(scheduleAt).toISOString() : null;
      const response = await fetch('/api/merchant/reel-studio', {
        method: 'POST',
        headers: { ...(adminMode ? {} : { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_post', applicationId, post: {
          projectId: activeProjectId,
          title: postTitle,
          caption: postCaption,
          hashtags: postHashtags,
          platforms,
          scheduledAt,
          staffPin
        } })
      });
      const result = await response.json() as { post?: ReelPost; error?: string };
      if (!response.ok || !result.post) throw new Error(result.error || 'Publishing draft could not be saved.');
      setData(current => current ? { ...current, posts: [result.post!, ...current.posts] } : current);
      setMessage('Publishing draft saved. Submit it to OnlineBar Admin when ready for review.');
      setActiveTab('Publishing queue');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Publishing draft could not be saved.');
    } finally {
      setWorking('');
    }
  };

  const addCaptionIdeas = () => {
    const seed = postCaption.trim() || projectData.caption.trim() || `${brand?.brand_name || data?.application.businessName || 'Your business'} has something for you.`;
    const business = brand?.brand_name || data?.application.businessName || 'Our team';
    const ideas = [
      `${business}: ${seed}`,
      `${seed} Make time for a moment worth sharing.`,
      `${seed} Save this for your next visit.`
    ];
    setPostCaption(ideas.join('\n\n').slice(0, 2200));
    setMessage('Three editable caption ideas added. Review and personalize them before submission.');
  };

  const submitPost = async (post: ReelPost) => {
    if ((!token && !adminMode) || !data) return;
    const staffPin = staffPinForMutation();
    if (staffPin === null) return;
    setWorking(`submit:${post.id}`);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/reel-studio', {
        method: 'POST',
        headers: { ...(adminMode ? {} : { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit_post', applicationId, postId: post.id, scheduledAt: post.scheduled_at, staffPin })
      });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(result.error || 'Publishing entry could not be submitted.');
      setData(current => current ? { ...current, posts: current.posts.map(item => item.id === post.id
        ? { ...item, status: 'pending_review' }
        : item) } : current);
      setMessage(result.message || 'Submitted for review.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Publishing entry could not be submitted.');
    } finally {
      setWorking('');
    }
  };

  const cancelPost = async (post: ReelPost) => {
    if ((!token && !adminMode) || !window.confirm('Cancel this publishing entry?')) return;
    setWorking(`cancel:${post.id}`);
    setError('');
    try {
      const response = await fetch('/api/merchant/reel-studio', {
        method: 'POST',
        headers: { ...(adminMode ? {} : { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel_post', applicationId, postId: post.id })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Publishing entry could not be cancelled.');
      setData(current => current ? { ...current, posts: current.posts.map(item => item.id === post.id ? { ...item, status: 'cancelled' } : item) } : current);
      setMessage('Publishing entry cancelled.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Publishing entry could not be cancelled.');
    } finally {
      setWorking('');
    }
  };

  const chooseProject = (project: Project) => {
    setActiveProjectId(project.id);
    setProjectName(project.name);
    replaceProjectData(project.project_data);
    setActiveTab('Editor');
    setMessage(`Editing ${project.name}.`);
  };

  const makeNewProject = () => {
    setActiveProjectId('');
    setProjectName('Untitled reel');
    replaceProjectData(emptyProject());
    setActiveTab('Editor');
    setMessage('New reel project started.');
  };

  const postDraftDisabled = !projectData.renderedAssetId;
  const statusColor: Record<string, string> = {
    draft: 'bg-slate-100 text-slate-700',
    pending_review: 'bg-amber-100 text-amber-900',
    approved: 'bg-emerald-100 text-emerald-900',
    scheduled: 'bg-violet-100 text-violet-900',
    rejected: 'bg-rose-100 text-rose-900',
    cancelled: 'bg-slate-100 text-slate-600'
  };

  return (
    <main className={`min-h-screen ${adminMode ? 'reelhouse-admin-light bg-slate-50 text-slate-900' : 'bg-slate-950 text-white'}`}>
      <header className="border-b border-white/10 bg-slate-900">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/merchant/network" className="rounded-lg border border-white/15 p-2 text-slate-300 hover:bg-white/5" aria-label="Back to merchant workspace"><ArrowLeft size={18} /></Link>
            <div>
              <p className="text-xs font-black uppercase tracking-[0.25em] text-amber-400">{adminMode ? 'Admin Content Operations' : 'OnBar Creator Workspace'}</p>
              <h1 className="mt-1 text-2xl font-black sm:text-3xl">Reelhouse Studio</h1>
              {data && <p className="mt-1 text-xs text-slate-400">{data.application.businessName} · {adminMode ? 'Admin-managed business workspace' : 'Private merchant workspace'}</p>}
            </div>
          </div>
          <button type="button" onClick={() => void reload()} disabled={loading || (!token && !adminMode)} className="inline-flex items-center gap-2 rounded-xl border border-white/15 px-4 py-2 text-sm font-bold text-slate-200 hover:bg-white/5 disabled:opacity-50">
            {loading ? <LoaderCircle size={16} className="animate-spin" /> : <RefreshCw size={16} />} Refresh
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {(error || message) && <div role={error ? 'alert' : 'status'} className={`mb-5 flex items-start justify-between gap-3 rounded-xl p-4 text-sm ${error ? 'border border-rose-400/30 bg-rose-400/10 text-rose-200' : 'border border-emerald-400/30 bg-emerald-400/10 text-emerald-200'}`}>
          <span>{error || message}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => { setError(''); setMessage(''); }}>×</button>
        </div>}

        {!applicationId && <div className="mb-5 rounded-xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-100">Choose an approved business to open Reelhouse. <Link className="font-bold underline" href={adminMode ? '/lord/merchant-reel-studio/studio' : '/merchant/network'}>Return to {adminMode ? 'admin studio' : 'merchant workspace'}</Link>.</div>}
        {!token && !adminMode && !loading && <div className="mb-5 rounded-xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-100"><Link className="font-bold underline" href="/merchant/network">Sign in through the merchant workspace</Link> to access the private media catalog.</div>}

        {data && <>
          <nav aria-label="Reelhouse tools" className="mb-6 flex gap-2 overflow-x-auto border-b border-white/10 pb-2">
            {tabLabels.map(tab => <button key={tab} type="button" onClick={() => setActiveTab(tab)} className={`shrink-0 rounded-t-lg px-4 py-3 text-xs font-black uppercase tracking-wide ${activeTab === tab ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-white/5'}`}>{tab}</button>)}
          </nav>

          {activeTab === 'Editor' && <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(300px,.8fr)]">
            <section className="space-y-5">
              <div className="rounded-2xl border border-white/10 bg-slate-900 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><h2 className="flex items-center gap-2 text-lg font-black"><Clapperboard size={20} className="text-amber-400" /> Reel timeline</h2><p className="mt-1 text-xs text-slate-400">Build and save a reel using media uploaded to this business.</p></div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={undoProjectEdit} disabled={!undoHistory.current.length} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-black disabled:opacity-40"><RotateCcw size={14} /> Undo</button>
                    <button type="button" onClick={redoProjectEdit} disabled={!redoHistory.current.length} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-black disabled:opacity-40"><RotateCw size={14} /> Redo</button>
                    <button type="button" onClick={makeNewProject} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-black"><Plus size={15} /> New project</button>
                  </div>
                </div>
                <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                  <label className="text-xs font-bold text-slate-300">Project name<input value={projectName} onChange={event => setProjectName(event.target.value)} maxLength={160} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                  <label className="text-xs font-bold text-slate-300">Aspect ratio<select value={projectData.aspectRatio} onChange={event => setProjectData(current => ({ ...current, aspectRatio: event.target.value as ProjectData['aspectRatio'], renderedAssetId: null }))} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white"><option value="9:16">9:16 vertical</option><option value="1:1">1:1 square</option><option value="16:9">16:9 landscape</option></select></label>
                  <label className="text-xs font-bold text-slate-300">Clip seconds<input type="number" min="0.5" max="30" step="0.5" value={clipDuration} onChange={event => setClipDuration(event.target.value)} className="mt-1 h-11 w-28 rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                </div>
                <div className="mt-4 flex flex-wrap items-end gap-3">
                  <label className="min-w-60 flex-1 text-xs font-bold text-slate-300">Add image or video<select value={selectedAssetId} onChange={event => setSelectedAssetId(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white"><option value="">Choose media…</option>{data.assets.filter(asset => asset.asset_type !== 'audio').map(asset => <option key={asset.id} value={asset.id}>{asset.file_name} · {asset.asset_type}</option>)}</select></label>
                  <button type="button" onClick={addClip} className="inline-flex h-11 items-center gap-2 rounded-lg bg-amber-400 px-4 text-sm font-black text-slate-950"><Plus size={16} /> Add to timeline</button>
                  <button type="button" onClick={() => uploadInput.current?.click()} className="inline-flex h-11 items-center gap-2 rounded-lg border border-white/15 px-4 text-sm font-bold"><Upload size={15} /> Upload media</button>
                  <input ref={uploadInput} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm" multiple className="hidden" onChange={event => void uploadFiles(event.target.files)} />
                </div>
                <div className="mt-4 rounded-xl border border-white/10 bg-slate-950 p-3">
                  <p className="text-xs font-black uppercase tracking-wide text-slate-300">Reusable templates</p>
                  <p className="mt-1 text-xs text-slate-500">Apply a starting look to every clip, then customize each one.</p>
                  <div className="mt-3 flex flex-wrap gap-2">{reelTemplates.map(template => <button key={template.name} type="button" onClick={() => applyTemplate(template)} className="rounded-lg border border-white/15 px-3 py-2 text-xs font-bold hover:border-amber-300/50 hover:bg-white/5">{template.name}</button>)}</div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-slate-950 p-3">
                  <div className="min-w-52 flex-1"><p className="text-xs font-black">Create reel variations</p><p className="mt-1 text-xs text-slate-500">Saves editable project drafts using your timeline or catalog assets. No posts are scheduled.</p></div>
                  <label className="text-xs font-bold text-slate-300">Number<input type="number" min="2" max="10" value={variationCount} onChange={event => setVariationCount(event.target.value)} className="mt-1 h-10 w-20 rounded-lg border border-white/10 bg-slate-900 px-2 text-sm text-white" /></label>
                  <button type="button" onClick={() => void generateVariations()} disabled={working !== ''} className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/15 px-3 text-xs font-black disabled:opacity-50"><Shuffle size={14} /> {working === 'variations' ? 'Saving variations…' : 'Generate drafts'}</button>
                </div>
                {projectData.clips.length === 0
                  ? <div className="mt-5 rounded-xl border border-dashed border-white/15 p-8 text-center text-sm text-slate-400">Upload media, then add images or videos to begin your timeline.</div>
                  : <ol className="mt-5 space-y-2">{projectData.clips.map((clip, index) => {
                    const asset = data.assets.find(item => item.id === clip.assetId);
                    return <li key={`${clip.assetId}-${index}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-slate-950 p-3">
                      {asset?.asset_type === 'image' ? <Image unoptimized src={asset.url} alt="" width={56} height={56} className="h-14 w-14 rounded-lg object-cover" /> : <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-slate-800"><Video size={20} className="text-amber-300" /></div>}
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{asset?.file_name || 'Removed asset'}</p><p className="text-xs text-slate-400">Clip {index + 1} · {clip.duration}s · {prettyStatus(clip.transition || 'cut')} · {prettyStatus(clip.filter || 'none')}</p></div>
                      <div className="flex gap-1">
                        <button type="button" onClick={() => setProjectData(current => {
                          if (index === 0) return current;
                          const clips = [...current.clips];
                          [clips[index - 1], clips[index]] = [clips[index], clips[index - 1]];
                          return { ...current, clips, renderedAssetId: null };
                        })} disabled={index === 0} aria-label={`Move clip ${index + 1} earlier`} className="rounded-lg border border-white/10 px-2 py-1 text-xs disabled:opacity-30">↑</button>
                        <button type="button" onClick={() => setProjectData(current => {
                          if (index >= current.clips.length - 1) return current;
                          const clips = [...current.clips];
                          [clips[index], clips[index + 1]] = [clips[index + 1], clips[index]];
                          return { ...current, clips, renderedAssetId: null };
                        })} disabled={index === projectData.clips.length - 1} aria-label={`Move clip ${index + 1} later`} className="rounded-lg border border-white/10 px-2 py-1 text-xs disabled:opacity-30">↓</button>
                        <button type="button" onClick={() => setProjectData(current => ({ ...current, clips: current.clips.filter((_, clipIndex) => clipIndex !== index), renderedAssetId: null }))} aria-label={`Remove clip ${index + 1}`} className="rounded-lg p-2 text-slate-400 hover:bg-rose-400/10 hover:text-rose-300"><Trash2 size={16} /></button>
                      </div>
                      <div className="grid w-full gap-3 border-t border-white/10 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                        <label className="text-xs font-bold text-slate-300">Duration · {clip.duration}s<input type="range" min="0.5" max="30" step="0.5" value={clip.duration} onChange={event => updateClip(index, { duration: Number(event.target.value) })} className="mt-2 block w-full accent-amber-400" /></label>
                        {asset?.asset_type === 'video' && <>
                          <label className="text-xs font-bold text-slate-300">Start offset · {clip.trimStart || 0}s<input type="range" min="0" max={Math.max(0, Math.min(60, (asset.duration_seconds || 60) - 0.5))} step="0.5" value={clip.trimStart || 0} onChange={event => updateClip(index, { trimStart: Number(event.target.value) })} className="mt-2 block w-full accent-amber-400" /></label>
                          <label className="text-xs font-bold text-slate-300">Video speed<select value={clip.speed || 1} onChange={event => updateClip(index, { speed: Number(event.target.value) })} className="mt-1 h-10 w-full rounded-lg border border-white/10 bg-slate-900 px-2 text-sm text-white">{[0.5, 1, 1.5, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
                        </>}
                        <label className="text-xs font-bold text-slate-300">Filter<select value={clip.filter || 'none'} onChange={event => updateClip(index, { filter: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-white/10 bg-slate-900 px-2 text-sm text-white">{filterOptions.map(filter => <option key={filter} value={filter}>{prettyStatus(filter)}</option>)}</select></label>
                        <label className="text-xs font-bold text-slate-300">Entry transition<select value={clip.transition || 'cut'} onChange={event => updateClip(index, { transition: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-white/10 bg-slate-900 px-2 text-sm text-white">{transitionOptions.map(transition => <option key={transition} value={transition}>{prettyStatus(transition)}</option>)}</select></label>
                        <label className="text-xs font-bold text-slate-300">Motion<select value={clip.motion || 'none'} onChange={event => updateClip(index, { motion: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-white/10 bg-slate-900 px-2 text-sm text-white">{motionOptions.map(motion => <option key={motion} value={motion}>{prettyStatus(motion.replace('-', ' '))}</option>)}</select></label>
                        <label className="text-xs font-bold text-slate-300">Clip caption<input maxLength={240} value={clip.caption || ''} onChange={event => updateClip(index, { caption: event.target.value })} placeholder="Optional caption for this clip" className="mt-1 h-10 w-full rounded-lg border border-white/10 bg-slate-900 px-2 text-sm text-white" /></label>
                        {([
                          ['brightness', clip.brightness ?? 1],
                          ['contrast', clip.contrast ?? 1],
                          ['saturation', clip.saturation ?? 1]
                        ] as const).map(([setting, value]) => <label key={setting} className="text-xs font-bold text-slate-300">{prettyStatus(setting)} · {value.toFixed(1)}<input type="range" min="0" max="2" step="0.1" value={value} onChange={event => updateClip(index, { [setting]: Number(event.target.value) })} className="mt-2 block w-full accent-amber-400" /></label>)}
                      </div>
                    </li>;
                  })}</ol>}
                <label className="mt-4 block text-xs font-bold text-slate-300">Reel caption overlay<textarea value={projectData.caption} onChange={event => setProjectData(current => ({ ...current, caption: event.target.value, renderedAssetId: null }))} maxLength={2000} rows={3} className="mt-1 w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white" placeholder="Add a short, readable caption for the video…" /></label>
                <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
                  <label className="text-xs font-bold text-slate-300">Optional soundtrack<select value={projectData.soundtrackAssetId || ''} onChange={event => setProjectData(current => ({ ...current, soundtrackAssetId: event.target.value || null, renderedAssetId: null }))} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white"><option value="">No soundtrack</option>{data.assets.filter(asset => asset.asset_type === 'audio').map(asset => <option key={asset.id} value={asset.id}>{asset.file_name}</option>)}</select></label>
                  <label className="text-xs font-bold text-slate-300">Volume<input type="range" min="0" max="1" step="0.05" value={projectData.soundtrackVolume} onChange={event => setProjectData(current => ({ ...current, soundtrackVolume: Number(event.target.value), renderedAssetId: null }))} className="mt-3 block h-8 w-40 accent-amber-400" /></label>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" onClick={() => void saveProject()} disabled={working !== ''} className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-black text-slate-950 disabled:opacity-50"><Check size={16} /> {working === 'save-project' ? 'Saving…' : 'Save project'}</button>
                  <button type="button" onClick={() => void exportReel()} disabled={exporting || working !== '' || projectData.clips.length === 0} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-4 py-2.5 text-sm font-black disabled:opacity-50"><Download size={16} /> {exporting ? 'Exporting video…' : 'Export WebM video'}</button>
                </div>
                <p className="mt-3 text-xs text-slate-500">Export renders in your browser and saves a WebM file to your private catalog. Upload/export sizes are limited to 100 MB.</p>
              </div>

              <form onSubmit={savePostDraft} className="rounded-2xl border border-white/10 bg-slate-900 p-5">
                <h2 className="flex items-center gap-2 text-lg font-black"><Send size={19} className="text-amber-400" /> Add to review queue</h2>
                <p className="mt-1 text-xs text-slate-400">Requires a saved project and exported video. Admin review is required; approval does not auto-publish.</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-bold text-slate-300">Post title<input required minLength={2} maxLength={160} value={postTitle} onChange={event => setPostTitle(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                  <label className="text-xs font-bold text-slate-300">Schedule time (optional)<input type="datetime-local" value={scheduleAt} onChange={event => setScheduleAt(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                </div>
                <label className="mt-3 block text-xs font-bold text-slate-300">Platform caption<textarea value={postCaption} onChange={event => setPostCaption(event.target.value)} maxLength={2200} rows={4} className="mt-1 w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white" /></label>
                <button type="button" onClick={addCaptionIdeas} className="mt-2 inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/5"><ListPlus size={14} /> Add 3 editable caption ideas</button>
                <label className="mt-3 block text-xs font-bold text-slate-300">Hashtags<input value={postHashtags} onChange={event => setPostHashtags(event.target.value)} maxLength={500} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                <div className="mt-3 flex flex-wrap gap-3">{data.platformIntegrations.map(platform => <label key={platform.id} className="flex items-center gap-2 text-xs font-bold text-slate-300"><input type="checkbox" checked={platforms.includes(platform.id)} onChange={event => setPlatforms(current => event.target.checked ? [...current, platform.id] : current.filter(item => item !== platform.id))} />{platform.label} · not connected</label>)}</div>
                <button type="submit" disabled={working !== '' || postDraftDisabled} title={postDraftDisabled ? 'Export the video first.' : undefined} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-black text-slate-950 disabled:opacity-40"><Plus size={16} /> {working === 'save-post' ? 'Saving…' : 'Save publishing draft'}</button>
                {postDraftDisabled && <p className="mt-2 text-xs text-amber-200">Export the current project before creating a publishing draft.</p>}
              </form>
            </section>

            <aside className="space-y-5">
              <div className="rounded-2xl border border-white/10 bg-slate-900 p-5">
                <h2 className="text-lg font-black">Preview</h2>
                <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-black">
                  {projectVideo ? <video key={projectVideo.id} controls playsInline src={projectVideo.url} className="mx-auto max-h-[34rem] w-full object-contain" /> : projectData.clips.length > 0 && data.assets.find(asset => asset.id === projectData.clips[0].assetId)?.asset_type === 'image'
                    ? <Image unoptimized src={data.assets.find(asset => asset.id === projectData.clips[0].assetId)?.url || ''} alt="First timeline clip" width={720} height={1280} className="mx-auto max-h-[34rem] w-full object-contain" />
                    : <div className="flex min-h-64 flex-col items-center justify-center gap-2 text-sm text-slate-500"><Play size={30} />Save an export to preview your reel.</div>}
                </div>
                <p className="mt-3 text-xs text-slate-400">A rendered preview becomes available after browser export. The preview is private and expires periodically.</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-slate-900 p-5">
                <div className="flex items-center justify-between"><h2 className="text-lg font-black">Saved projects</h2><span className="text-xs text-slate-400">{data.projects.length}</span></div>
                <div className="mt-3 space-y-2">{data.projects.length ? data.projects.map(project => <button key={project.id} type="button" onClick={() => chooseProject(project)} className={`w-full rounded-lg border p-3 text-left ${activeProjectId === project.id ? 'border-amber-300 bg-amber-300/10' : 'border-white/10 hover:bg-white/5'}`}><span className="block truncate text-sm font-bold">{project.name}</span><span className="text-xs text-slate-400">{project.project_data.clips.length} clips · Updated {new Date(project.updated_at).toLocaleDateString()}</span></button>) : <p className="text-sm text-slate-500">Saved projects will appear here.</p>}</div>
              </div>
            </aside>
          </div>}

          {activeTab === 'Media catalog' && <section className="rounded-2xl border border-white/10 bg-slate-900 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-2 text-lg font-black"><ImagePlus size={20} className="text-amber-400" /> Private media catalog</h2><p className="mt-1 text-xs text-slate-400">Only this merchant workspace can access these files.</p></div><button type="button" onClick={() => uploadInput.current?.click()} className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-black text-slate-950"><Upload size={16} /> Upload files</button><input ref={uploadInput} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm" multiple className="hidden" onChange={event => void uploadFiles(event.target.files)} /></div>
            {data.assets.length === 0 ? <div className="mt-5 rounded-xl border border-dashed border-white/15 p-10 text-center text-sm text-slate-400">Your catalog is empty. Upload image, video, or audio files to begin.</div>
              : <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{data.assets.map(asset => <article key={asset.id} className="overflow-hidden rounded-xl border border-white/10 bg-slate-950">
                <div className="flex h-44 items-center justify-center bg-black">{asset.asset_type === 'image' ? <Image unoptimized src={asset.url} alt={asset.file_name} width={480} height={320} className="h-full w-full object-contain" /> : asset.asset_type === 'video' ? <video controls playsInline src={asset.url} className="h-full w-full object-contain" /> : <audio controls src={asset.url} className="w-[90%]" />}</div>
                <div className="p-3"><p className="truncate text-sm font-bold">{asset.file_name}</p><p className="mt-1 text-xs text-slate-400">{prettyStatus(asset.asset_type)} · {bytesLabel(asset.size_bytes)}</p><button type="button" onClick={() => void deleteAsset(asset)} disabled={working === `delete:${asset.id}`} className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-rose-300 hover:text-rose-200 disabled:opacity-50"><Trash2 size={14} />Remove</button></div>
              </article>)}</div>}
          </section>}

          {activeTab === 'Publishing queue' && <section className="rounded-2xl border border-white/10 bg-slate-900 p-5">
            <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-black">Review and publishing queue</h2><p className="mt-1 text-xs text-slate-400">Submissions are reviewed by OnlineBar Admin. Approved entries are not automatically posted.</p></div><span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-bold">{data.posts.length} entries</span></div>
            <div className="mt-4 space-y-3">{data.posts.length ? data.posts.map(post => <article key={post.id} className="rounded-xl border border-white/10 bg-slate-950 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-black">{post.title}</h3><p className="mt-1 text-xs text-slate-400">{post.platforms.map(platform => platform[0].toUpperCase() + platform.slice(1)).join(', ')}{post.scheduled_at ? ` · Requested ${new Date(post.scheduled_at).toLocaleString()}` : ''}</p></div><span className={`rounded-full px-3 py-1 text-[10px] font-black uppercase ${statusColor[post.status] || 'bg-slate-800 text-white'}`}>{prettyStatus(post.status)}</span></div>
              {post.caption && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-300">{post.caption}</p>}
              {post.review_note && <p className="mt-3 rounded-lg bg-rose-400/10 p-3 text-xs text-rose-200">Admin note: {post.review_note}</p>}
              {['approved', 'scheduled'].includes(post.status) && <p className="mt-3 text-xs text-amber-200">Approved in OnBar only. Publish manually; no social account is connected.</p>}
              <div className="mt-3 flex flex-wrap gap-2">{post.status === 'draft' && <button type="button" onClick={() => void submitPost(post)} disabled={working !== ''} className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-black text-slate-950 disabled:opacity-50">{working === `submit:${post.id}` ? 'Submitting…' : 'Submit for review'}</button>}{['draft', 'pending_review', 'approved', 'scheduled'].includes(post.status) && data.role === 'owner' && <button type="button" onClick={() => void cancelPost(post)} disabled={working !== ''} className="rounded-lg border border-white/15 px-3 py-2 text-xs font-bold text-slate-300 disabled:opacity-50">Cancel entry</button>}</div>
            </article>) : <div className="rounded-xl border border-dashed border-white/15 p-10 text-center text-sm text-slate-400">No publishing entries yet. Export a reel, then create a draft in the Editor.</div>}</div>
          </section>}

          {activeTab === 'Brand kit' && brand && <section className="grid gap-5 lg:grid-cols-[1fr_.7fr]">
            <form onSubmit={saveBrand} className="rounded-2xl border border-white/10 bg-slate-900 p-5">
              <h2 className="flex items-center gap-2 text-lg font-black"><Palette size={20} className="text-amber-400" /> Business brand kit</h2>
              <p className="mt-1 text-xs text-slate-400">Owner-only settings. Logo and accent colour are used in browser exports.</p>
              <fieldset disabled={data.role !== 'owner' || working !== ''} className="mt-4 space-y-3 disabled:opacity-60">
                <label className="block text-xs font-bold text-slate-300">Brand name<input value={brand.brand_name} onChange={event => setBrand(current => current ? { ...current, brand_name: event.target.value } : current)} maxLength={120} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                <div className="grid gap-3 sm:grid-cols-2"><label className="block text-xs font-bold text-slate-300">Accent colour<input type="color" value={brand.accent_color} onChange={event => setBrand(current => current ? { ...current, accent_color: event.target.value } : current)} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 p-1" /></label>
                  <label className="block text-xs font-bold text-slate-300">Watermark position<select value={brand.watermark_position} onChange={event => setBrand(current => current ? { ...current, watermark_position: event.target.value } : current)} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white">{['top-left', 'top-right', 'bottom-left', 'bottom-right', 'off'].map(position => <option key={position} value={position}>{prettyStatus(position)}</option>)}</select></label></div>
                <label className="block text-xs font-bold text-slate-300">Logo image<select value={brand.logo_asset_id || ''} onChange={event => setBrand(current => current ? { ...current, logo_asset_id: event.target.value || null } : current)} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white"><option value="">No logo</option>{data.assets.filter(asset => asset.asset_type === 'image').map(asset => <option key={asset.id} value={asset.id}>{asset.file_name}</option>)}</select></label>
                <label className="block text-xs font-bold text-slate-300">End-card text<input value={brand.end_card} onChange={event => setBrand(current => current ? { ...current, end_card: event.target.value } : current)} maxLength={180} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                <label className="block text-xs font-bold text-slate-300">Default hashtags<input value={brand.default_hashtags} onChange={event => setBrand(current => current ? { ...current, default_hashtags: event.target.value } : current)} maxLength={500} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                <label className="block text-xs font-bold text-slate-300">Shop link<input type="url" value={brand.shop_url} onChange={event => setBrand(current => current ? { ...current, shop_url: event.target.value } : current)} maxLength={1000} placeholder="https://…" className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white" /></label>
                <button type="submit" className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-black text-slate-950">{working === 'save-brand' ? 'Saving…' : 'Save brand kit'}</button>
              </fieldset>
              {data.role !== 'owner' && <p className="mt-3 text-xs text-amber-200">Ask the business owner to change brand settings.</p>}
            </form>
            <aside className="rounded-2xl border border-white/10 bg-slate-900 p-5"><h2 className="font-black">Connected channels</h2><p className="mt-1 text-xs text-slate-400">Accounts are not connected in this deployment.</p><div className="mt-4 space-y-2">{data.platformIntegrations.map(platform => <div key={platform.id} className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-950 p-3"><span className="text-sm font-bold">{platform.label}</span><span className="text-[10px] font-black uppercase text-amber-200">Not connected</span></div>)}</div><p className="mt-4 text-xs leading-5 text-slate-500">Do not treat admin approval or a requested schedule as a social post. Posting requires separate merchant OAuth integrations and provider credentials.</p></aside>
          </section>}

          {activeTab === 'Analytics' && <section className="rounded-2xl border border-white/10 bg-slate-900 p-5">
            <h2 className="text-lg font-black">Verified order attribution</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-400">{data.analytics.note}</p>
            {!data.analytics.orderAttributionAvailable && <p role="status" className="mt-4 rounded-lg border border-amber-300/20 bg-amber-300/5 p-3 text-xs text-amber-100">Order-attribution data could not be queried right now. Refresh later; unavailable data is not reported as confirmed zero performance.</p>}
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{data.posts.filter(post => ['approved', 'scheduled'].includes(post.status)).map(post => {
              let trackedUrl = '';
              if (brand?.shop_url) {
                try {
                  const target = new URL(brand.shop_url);
                  target.searchParams.set('utm_id', post.id);
                  trackedUrl = target.toString();
                } catch {
                  trackedUrl = '';
                }
              }
              return <article key={post.id} className="rounded-xl border border-white/10 bg-slate-950 p-4"><h3 className="truncate font-black">{post.title}</h3><p className="mt-3 text-2xl font-black text-amber-300">{post.metrics.attributedOrders}</p><p className="text-xs text-slate-400">verified attributed orders</p><p className="mt-3 text-lg font-bold">KES {new Intl.NumberFormat('en-KE', { maximumFractionDigits: 0 }).format(post.metrics.attributedSalesKsh)}</p><p className="text-xs text-slate-400">verified attributed sales</p>{trackedUrl && <a href={trackedUrl} target="_blank" rel="noreferrer" className="mt-3 block break-all text-xs text-amber-200 underline">Open tracked shop link · utm_id={post.id}</a>}</article>;
            })}</div>
            {!data.posts.some(post => ['approved', 'scheduled'].includes(post.status)) && <div className="mt-5 rounded-xl border border-dashed border-white/15 p-8 text-center text-sm text-slate-400">Analytics will appear after a post is approved and orders are recorded with its verified attribution ID.</div>}
            <div className="mt-5 rounded-xl border border-amber-300/20 bg-amber-300/5 p-4 text-xs leading-5 text-amber-100">No view, impression, or like counts are reported here. Social analytics and automatic publishing remain unavailable until merchant-specific platform accounts are connected.</div>
          </section>}
        </>}

        {loading && !data && <div className="flex min-h-64 items-center justify-center gap-3 text-sm text-slate-300"><LoaderCircle className="animate-spin" /> Loading private Reelhouse data…</div>}
      </div>
      <footer className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-5 text-xs text-slate-500 sm:px-6"><span><Music2 size={14} className="mr-1 inline" />Reelhouse Studio · {adminMode ? 'Admin content operations' : 'Merchant content workspace'}</span><Link href={adminMode ? '/lord/merchant-reel-studio' : '/merchant/network'} className="font-bold text-amber-300 hover:underline">Back to {adminMode ? 'review queue' : 'merchant workspace'}</Link></footer>
      {adminMode && <style jsx global>{`
        .reelhouse-admin-light.bg-slate-50 {
          background-color: #f8fafc;
          color: #0f172a;
        }
        .reelhouse-admin-light header,
        .reelhouse-admin-light [class*="bg-slate-900"] {
          background-color: #fff;
          border-color: #e2e8f0;
        }
        .reelhouse-admin-light [class*="bg-slate-950"] {
          background-color: #f8fafc;
        }
        .reelhouse-admin-light [class*="border-white/"] {
          border-color: #e2e8f0;
        }
        .reelhouse-admin-light [class*="text-white"] {
          color: #0f172a;
        }
        .reelhouse-admin-light button[class*="text-white"],
        .reelhouse-admin-light button [class*="text-white"] {
          color: #fff;
        }
        .reelhouse-admin-light [class*="text-slate-200"],
        .reelhouse-admin-light [class*="text-slate-300"],
        .reelhouse-admin-light [class*="text-slate-400"] {
          color: #475569;
        }
        .reelhouse-admin-light [class*="text-amber-100"],
        .reelhouse-admin-light [class*="text-amber-200"],
        .reelhouse-admin-light [class*="text-amber-300"],
        .reelhouse-admin-light [class*="text-amber-400"] {
          color: #92400e;
        }
        .reelhouse-admin-light [class*="text-emerald-200"] {
          color: #166534;
        }
        .reelhouse-admin-light [class*="text-rose-200"] {
          color: #9f1239;
        }
        .reelhouse-admin-light [class*="bg-amber-300/10"],
        .reelhouse-admin-light [class*="bg-amber-300/5"] {
          background-color: #fffbeb;
        }
        .reelhouse-admin-light [class*="bg-emerald-400/10"] {
          background-color: #f0fdf4;
        }
        .reelhouse-admin-light [class*="bg-rose-400/10"] {
          background-color: #fff1f2;
        }
        .reelhouse-admin-light [class*="hover:bg-white/5"]:hover {
          background-color: #f1f5f9;
        }
      `}</style>}
    </main>
  );
}
