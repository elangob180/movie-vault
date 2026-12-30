import React, { useState, useEffect, useRef, useMemo, useCallback, memo, useDeferredValue } from 'react';
import './index.css';
import { ThemeSwitcher, loadThemePrefs, applyThemePrefs } from './components/ThemeSystem.jsx';
import { ToastContainer } from './components/ToastSystem.jsx';
import { ShortcutsModal } from './components/ShortcutsModal.jsx';
import { Sparkline, AnimatedNumber } from './components/Sparkline.jsx';
import { AdvancedFilterBar, applyAdvancedFilters, DEFAULT_ADV_FILTERS } from './components/AdvancedFilterBar.jsx';
import { CommandPalette } from './components/CommandPalette.jsx';
import { CalendarTab } from './pages/CalendarPage.jsx';
import { SettingsTab } from './pages/SettingsPage.jsx';
import { MoodPage } from './pages/MoodPage.jsx';
import { WatchPartyPage } from './pages/WatchPartyPage.jsx';
import { SmartCollectionsPanel } from './components/SmartCollectionsPanel.jsx';
import { StudioAdvancedPanel } from './components/StudioAdvancedPanel.jsx';
import { DashboardAnalytics } from './components/DashboardAnalytics.jsx';
import { LibraryToolsPanel } from './components/LibraryToolsPanel.jsx';

const API = (
  (typeof localStorage !== 'undefined' && localStorage.getItem('cinevault_api_url')) ||
  import.meta.env.VITE_API_URL ||
  'http://127.0.0.1:3001'
).replace(/\/+$/, '');
const getBrowserDownloadUrl = (filePath, cleanup = false) =>
  `${API}/api/download-file?path=${encodeURIComponent(filePath || '')}${cleanup ? '&cleanup=1' : ''}`;
const getDirectBrowserDownloadUrl = (url, mode = 'video', title = '') =>
  `${API}/api/direct-browser-download?url=${encodeURIComponent(url || '')}&mode=${encodeURIComponent(mode || 'video')}&title=${encodeURIComponent(title || '')}`;
const triggerBrowserDownload = (href, filename = '') => {
  const a = document.createElement('a');
  a.href = href;
  if (filename) a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
};
const CURRENT_YEAR = new Date().getFullYear();

function getDynamicYearRange(minYear = 2012, includeOld = false) {
  const list = [];
  for (let y = CURRENT_YEAR; y >= minYear; y--) {
    list.push(String(y));
  }
  if (includeOld) list.push('Old');
  return list;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtSize(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GB';
}
function fmtExt(ext) {
  const map = { '.mp4': '🎬', '.mkv': '🎬', '.avi': '🎬', '.webm': '🎬', '.mp3': '🎵', '.m4a': '🎵', '.wav': '🎵', '.jpg': '🖼️', '.png': '🖼️' };
  return map[ext] || '📄';
}
function fmtTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function pathNormalize(p) { return p.replace(/.*downloads[\\/]/, ''); }

function flattenFiles(nodes = []) {
  return nodes.flatMap((node) => [node, ...(node.children ? flattenFiles(node.children) : [])]);
}
function matchesDownloadFile(filePath, download) {
  if (!filePath || !download) return false;
  const knownPaths = [
    download.filePath, download.outputPath,
    download.filePath?.replace(/\.part$/, ''),
    download.outputPath ? `${download.outputPath}.part` : '',
  ].filter(Boolean);
  return knownPaths.includes(filePath);
}
function downloadStatusClass(status) {
  if (status === 'completed') return 'badge-green';
  if (status === 'paused' || status === 'stopping') return 'badge-yellow';
  if (status === 'error') return 'badge-red';
  return 'badge-purple';
}
function downloadStatusLabel(status) {
  if (!status) return 'Idle';
  return `${status.charAt(0).toUpperCase()}${status.slice(1)}`;
}
function isBusyStatus(status) { return ['preparing', 'downloading', 'stopping'].includes(status); }
function isTrackableDownload(status) { return ['preparing', 'downloading', 'stopping', 'paused'].includes(status); }

function buildDownloadEntries(files = [], activeDownload) {
  const entries = [];
  const seen = new Set();
  const pushEntry = (entry) => {
    const key = entry.path || entry.name;
    if (!key || seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };
  if (activeDownload?.filePath || activeDownload?.outputPath) {
    const activePath = activeDownload.filePath || activeDownload.outputPath;
    pushEntry({ name: activeDownload.fileName || activePath.split(/[\/\\]/).pop(), path: activePath, size: activeDownload.downloadedBytes || 0, downloadedLabel: activeDownload.downloadedLabel || '', totalLabel: activeDownload.totalLabel || '', percent: activeDownload.percent || 0, status: activeDownload.status || '', isTracked: true });
  }
  (activeDownload?.queueItems || []).forEach((item) => { pushEntry({ name: item.name, path: item.fileUrl, size: item.sizeBytes || 0, downloadedLabel: '', totalLabel: item.sizeLabel || '', percent: 0, status: item.status || 'queued', isTracked: false }); });
  flattenFiles(files).filter((node) => node.type === 'file').forEach((file) => {
    const tracked = matchesDownloadFile(file.path, activeDownload);
    if (!tracked && !file.name.endsWith('.part')) return;
    pushEntry({ name: file.name, path: file.path, size: file.size || 0, downloadedLabel: tracked ? activeDownload?.downloadedLabel || fmtSize(file.size) : fmtSize(file.size), totalLabel: tracked ? activeDownload?.totalLabel || '' : '', percent: tracked ? activeDownload?.percent || 0 : 0, status: tracked ? activeDownload?.status || 'partial' : 'partial', isTracked: tracked });
  });
  return entries;
}

// ── ProgressBar ───────────────────────────────────────────────────────────────
function ProgressBar({ percent, color }) {
  return (
    <div className="progress-container">
      <div className="progress-bar" style={{ width: `${percent}%`, background: color || undefined }} />
      <span className="progress-label">{Math.floor(percent)}%</span>
    </div>
  );
}

// Helper to extract YouTube video ID and build secure embed URL (supports shorts, mobile, trailing slashes, etc.)
function getYouTubeEmbedUrl(url) {
  if (!url) return null;
  try {
    const regExp = /^.*(?:(?:youtu\.be\/|v\/|vi\/|u\/\w\/|embed\/|shorts\/)|(?:(?:watch)?\?vi?=|&vi?=))([^#\&\?\/]*).*/;
    const match = url.match(regExp);
    if (match && match[1]) {
      const id = match[1].substring(0, 11);
      if (id.length === 11) {
        return `https://www.youtube.com/embed/${id}?autoplay=1`;
      }
    }
  } catch {}
  return null;
}

// ── VideoModal (Pro Player) ───────────────────────────────────────────────────
function VideoModal({ filePath, onClose, onDownload, playlistFiles = [], onSelectFile }) {
  if (!filePath) return null;
  return <VideoModalInner key={filePath} filePath={filePath} onClose={onClose} onDownload={onDownload} playlistFiles={playlistFiles} onSelectFile={onSelectFile} />;
}

function VideoModalInner({ filePath, onClose, onDownload, playlistFiles = [], onSelectFile }) {

  const [isTheater, setIsTheater]                 = useState(false);
  const [playSpeed, setPlaySpeed]                 = useState(1);
  const [useServerFallback, setUseServerFallback] = useState(false);
  const [isPlaying, setIsPlaying]                 = useState(false);
  const [isMuted, setIsMuted]                     = useState(false);
  const [volume, setVolume]                       = useState(1);
  const [audioBoost, setAudioBoost]               = useState(1); // 1x to 4x (400%)
  const [eqPreset, setEqPreset]                   = useState('normal');
  const [brightness, setBrightness]               = useState(100);
  const [contrast, setContrast]                   = useState(100);
  const [rotation, setRotation]                   = useState(0); // 0, 90, 180, 270
  const [isFlipped, setIsFlipped]                 = useState(false);
  const [currentTime, setCurrentTime]             = useState(0);
  const [duration, setDuration]                   = useState(0);
  const [isLooping, setIsLooping]                 = useState(false);
  const [serverSubTracks, setServerSubTracks]     = useState([]);
  const [activeSubLang, setActiveSubLang]         = useState('');
  const [audioTracks, setAudioTracks]             = useState([]);
  const [activeAudioTrack, setActiveAudioTrack]   = useState(null);
  const [fitMode, setFitMode]                     = useState('contain'); // contain | cover | fill
  const [showControls, setShowControls]           = useState(true);
  const [showSettings, setShowSettings]           = useState(false);
  const [activeTab, setActiveTab]                 = useState('general'); // general | audio | video | subs
  const [bookmarks, setBookmarks]                 = useState([]);
  const [abLoop, setAbLoop]                       = useState({ a: null, b: null });
  const [osd, setOsd]                             = useState('');
  const [isFullscreen, setIsFullscreen]           = useState(false);
  const [buffered, setBuffered]                   = useState(0);
  const [hoverTime, setHoverTime]                 = useState(null);
  const [hoverPos, setHoverPos]                   = useState(0);
  const [sleepTimer, setSleepTimer]               = useState(null); // minutes
  const [sleepRemaining, setSleepRemaining]       = useState(null);

  // Subtitles state + Item 3 per-title style/language prefs, mini-player & next-episode autoplay
  const titlePrefsKey = `cinevault_vp_prefs_${filePath}`;
  const savedTitlePrefs = useMemo(() => {
    try { return JSON.parse(localStorage.getItem(titlePrefsKey) || '{}'); } catch { return {}; }
  }, [titlePrefsKey]);

  const [subtitles, setSubtitles]                 = useState([]); // { start, end, text }
  const [currentSub, setCurrentSub]               = useState('');
  const [subDelay, setSubDelay]                   = useState(0); // seconds
  const [subSize, setSubSize]                     = useState('medium'); // small, medium, large
  const [subColor, setSubColor]                   = useState(savedTitlePrefs.subColor || '#ffffff');
  const [subBgOpacity, setSubBgOpacity]           = useState(savedTitlePrefs.subBgOpacity ?? 0.78);
  const [subEdge, setSubEdge]                     = useState(savedTitlePrefs.subEdge || 'shadow'); // shadow | outline | none
  const [isMini, setIsMini]                       = useState(false);
  const [miniPos, setMiniPos]                     = useState({ right: 20, bottom: 20 });
  const miniDragRef                               = useRef(null);
  const [nextCountdown, setNextCountdown]         = useState(null);
  const nextTimerRef                              = useRef(null);

  const nextEpisode = useMemo(() => {
    if (!filePath || filePath.startsWith('http') || !playlistFiles.length) return null;
    const normDir = (p) => p.replace(/[\\/][^\\/]+$/, '');
    const curDir = normDir(filePath);
    const sameFolder = playlistFiles
      .filter(f => f.path && normDir(f.path) === curDir)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const idx = sameFolder.findIndex(f => f.path === filePath);
    if (idx >= 0 && idx + 1 < sameFolder.length) return sameFolder[idx + 1];
    return null;
  }, [filePath, playlistFiles]);

  useEffect(() => {
    if (savedTitlePrefs.activeSubLang) setActiveSubLang(savedTitlePrefs.activeSubLang);
    if (savedTitlePrefs.activeAudioTrack !== undefined) setActiveAudioTrack(savedTitlePrefs.activeAudioTrack);
    if (savedTitlePrefs.subSize) setSubSize(savedTitlePrefs.subSize);
    if (typeof savedTitlePrefs.subDelay === 'number') setSubDelay(savedTitlePrefs.subDelay);
  }, [titlePrefsKey]);

  useEffect(() => {
    try {
      localStorage.setItem(titlePrefsKey, JSON.stringify({
        subColor, subBgOpacity, subEdge, subDelay, subSize, activeAudioTrack, activeSubLang,
      }));
    } catch {}
  }, [titlePrefsKey, subColor, subBgOpacity, subEdge, subDelay, subSize, activeAudioTrack, activeSubLang]);

  useEffect(() => {
    return () => clearInterval(nextTimerRef.current);
  }, []);

  const handleVideoEnded = () => {
    onPlayPause();
    if (nextEpisode && onSelectFile) {
      setNextCountdown(5);
      clearInterval(nextTimerRef.current);
      nextTimerRef.current = setInterval(() => {
        setNextCountdown(prev => {
          if (prev === null) return null;
          if (prev <= 1) {
            clearInterval(nextTimerRef.current);
            onSelectFile(nextEpisode.path);
            return null;
          }
          return prev - 1;
        });
      }, 1000);
    }
  };

  const cancelNextEpisode = () => {
    clearInterval(nextTimerRef.current);
    setNextCountdown(null);
  };

  const onMiniDragStart = (e) => {
    if (!isMini) return;
    miniDragRef.current = { startX: e.clientX, startY: e.clientY, startRight: miniPos.right, startBottom: miniPos.bottom };
    const onMove = (ev) => {
      if (!miniDragRef.current) return;
      const dx = ev.clientX - miniDragRef.current.startX;
      const dy = ev.clientY - miniDragRef.current.startY;
      setMiniPos({
        right: Math.max(8, miniDragRef.current.startRight - dx),
        bottom: Math.max(8, miniDragRef.current.startBottom - dy),
      });
    };
    const onUp = () => {
      miniDragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const videoRef      = useRef(null);
  const wrapRef       = useRef(null);
  const hideTimer     = useRef(null);
  const osdTimer      = useRef(null);
  const sleepIntRef   = useRef(null);
  const audioCtxRef   = useRef(null);
  const gainNodeRef   = useRef(null);
  const eqBiquadRef   = useRef(null);
  const safePathKey = useMemo(() => {
    try {
      return btoa(unescape(encodeURIComponent(filePath))).slice(0, 32);
    } catch {
      return encodeURIComponent(filePath).replace(/[^a-zA-Z0-9]/g, '_').slice(-32);
    }
  }, [filePath]);
  const storageKey    = `cv_pos_${safePathKey}`;

  const isOnline      = filePath.startsWith('http://') || filePath.startsWith('https://');
  const ytEmbedUrl    = isOnline ? getYouTubeEmbedUrl(filePath) : null;
  const streamUrl     = isOnline
    ? filePath
    : `${API}/stream/${encodeURIComponent(pathNormalize(filePath))}`;
  const showHtmlVideo = !ytEmbedUrl || useServerFallback;
  const fileName      = filePath.split(/[\/\\]/).pop();

  // ── OSD Flash ──────────────────────────────────────────────────────
  const flash = (msg) => {
    setOsd(msg);
    clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => setOsd(''), 1600);
  };

  // ── Web Audio API setup for Audio Booster & Equalizer ──────────────
  const initAudioNodes = () => {
    if (audioCtxRef.current || !videoRef.current) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(videoRef.current);
      const gain = ctx.createGain();
      const eq = ctx.createBiquadFilter();

      eq.type = 'peaking';
      eq.frequency.value = 1000;
      eq.gain.value = 0;

      source.connect(gain);
      gain.connect(eq);
      eq.connect(ctx.destination);

      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      eqBiquadRef.current = eq;
    } catch (e) {
      // Ignore CORS / already connected errors gracefully
    }
  };

  const handleAudioBoost = (val) => {
    const boost = parseFloat(val);
    setAudioBoost(boost);
    initAudioNodes();
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = boost;
    }
    flash(`🔊 Audio Boost: ${Math.round(boost * 100)}%`);
  };

  const handleEqPreset = (preset) => {
    setEqPreset(preset);
    initAudioNodes();
    if (!eqBiquadRef.current) return;
    const eq = eqBiquadRef.current;
    if (preset === 'normal') { eq.type = 'peaking'; eq.frequency.value = 1000; eq.gain.value = 0; }
    else if (preset === 'bass') { eq.type = 'lowshelf'; eq.frequency.value = 200; eq.gain.value = 8; }
    else if (preset === 'vocal') { eq.type = 'peaking'; eq.frequency.value = 2000; eq.gain.value = 6; }
    else if (preset === 'treble') { eq.type = 'highshelf'; eq.frequency.value = 4000; eq.gain.value = 7; }
    else if (preset === 'movie') { eq.type = 'peaking'; eq.frequency.value = 150; eq.gain.value = 5; }
    flash(`🎵 EQ: ${preset.toUpperCase()}`);
  };

  // ── Subtitle Parser (.srt / .vtt) ──────────────────────────────────
  const parseSRTorVTT = (text) => {
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const parsed = [];
    let i = 0;
    const timeReg = /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/;

    while (i < lines.length) {
      const line = lines[i].trim();
      const match = timeReg.exec(line);
      if (match) {
        const start = (+match[1]) * 3600 + (+match[2]) * 60 + (+match[3]) + (+match[4]) / 1000;
        const end = (+match[5]) * 3600 + (+match[6]) * 60 + (+match[7]) + (+match[8]) / 1000;
        i++;
        let subText = '';
        while (i < lines.length && lines[i].trim() !== '') {
          subText += (subText ? '\n' : '') + lines[i].trim().replace(/<[^>]*>/g, '');
          i++;
        }
        if (subText) parsed.push({ start, end, text: subText });
      } else {
        i++;
      }
    }
    return parsed;
  };

  const handleSubFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const content = evt.target.result;
      const parsed = parseSRTorVTT(content);
      setSubtitles(parsed);
      flash(`💬 Loaded ${parsed.length} Subtitles`);
    };
    reader.readAsText(file);
  };

  // ── Snapshot / Screenshot Capture ──────────────────────────────────
  const captureSnapshot = () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth || 1920;
      canvas.height = v.videoHeight || 1080;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `Snapshot_${fileName.replace(/\.[^/.]+$/, "")}_${Math.floor(currentTime)}s.png`;
      a.click();
      flash('📸 Snapshot Saved!');
    } catch (err) {
      flash('⚠️ Screenshot blocked (CORS)');
    }
  };

  // ── Auto-hide controls timer ───────────────────────────────────────
  const resetHideTimer = () => {
    setShowControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => { if (isPlaying) setShowControls(false); }, 3000);
  };

  // ── Sleep Timer Logic ──────────────────────────────────────────────
  const handleSetSleepTimer = (mins) => {
    clearInterval(sleepIntRef.current);
    if (!mins) {
      setSleepTimer(null);
      setSleepRemaining(null);
      flash('⏱ Sleep Timer Off');
      return;
    }
    setSleepTimer(mins);
    let targetTime = Date.now() + mins * 60 * 1000;
    setSleepRemaining(mins * 60);

    sleepIntRef.current = setInterval(() => {
      const remainingSec = Math.max(0, Math.round((targetTime - Date.now()) / 1000));
      setSleepRemaining(remainingSec);
      if (remainingSec <= 0) {
        clearInterval(sleepIntRef.current);
        if (videoRef.current) videoRef.current.pause();
        setSleepTimer(null);
        setSleepRemaining(null);
        flash('🌙 Sleep Timer Expired — Paused');
      }
    }, 1000);
    flash(`⏱ Sleep Timer set for ${mins} mins`);
  };

  useEffect(() => {
    return () => clearInterval(sleepIntRef.current);
  }, []);

  // ── Video events ───────────────────────────────────────────────────
  const onLoaded = () => {
    const v = videoRef.current; if (!v) return;
    setDuration(v.duration || 0);
    const saved = parseFloat(localStorage.getItem(storageKey));
    if (saved && saved > 5 && saved < v.duration - 5) {
      v.currentTime = saved;
      flash(`▶ Resumed at ${fmtVideoTime(saved)}`);
    }
    v.playbackRate = playSpeed;
    v.volume = volume;
    v.muted = isMuted;
    v.loop = isLooping;
  };

  const lastSavedProgressRef = useRef(0);
  const onTimeUpdate = () => {
    const v = videoRef.current; if (!v) return;
    const t = v.currentTime;
    setCurrentTime(t);
    localStorage.setItem(storageKey, t);
    const now = Date.now();
    if (now - lastSavedProgressRef.current > 3000 && v.duration > 0) {
      lastSavedProgressRef.current = now;
      try {
        const map = JSON.parse(localStorage.getItem('cinevault_watch_progress') || '{}');
        map[filePath] = { time: t, duration: v.duration, updatedAt: now };
        localStorage.setItem('cinevault_watch_progress', JSON.stringify(map));
        if (!filePath.startsWith('http')) {
          fetch(`${API}/api/remote/progress`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileKey: filePath, position: t, duration: v.duration, deviceName: 'Host' }),
          }).catch(() => {});
        }
      } catch {}
    }

    // A-B Loop enforcement
    if (abLoop.a !== null && abLoop.b !== null && t >= abLoop.b) {
      v.currentTime = abLoop.a;
    }

    if (v.buffered.length) setBuffered((v.buffered.end(v.buffered.length - 1) / v.duration) * 100);

    // Update subtitles matching current time
    if (subtitles.length > 0) {
      const adjustedT = t - subDelay;
      const match = subtitles.find(s => adjustedT >= s.start && adjustedT <= s.end);
      setCurrentSub(match ? match.text : '');
    }
  };

  const onPlayPause = () => setIsPlaying(!videoRef.current?.paused);

  // ── Controls ───────────────────────────────────────────────────────
  const togglePlay = () => {
    const v = videoRef.current; if (!v) return;
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume();
    }
    if (v.paused) { v.play(); flash('▶ Play'); } else { v.pause(); flash('⏸ Pause'); }
  };

  const seek = (delta) => {
    const v = videoRef.current; if (!v) return;
    v.currentTime = Math.max(0, Math.min(duration, v.currentTime + delta));
    flash(`${delta > 0 ? '⏩' : '⏪'} ${Math.abs(delta)}s`);
  };

  const stepFrame = (frames) => {
    const v = videoRef.current; if (!v) return;
    v.pause();
    const frameTime = 1 / 25; // ~0.04s per frame
    v.currentTime = Math.max(0, Math.min(duration, v.currentTime + frames * frameTime));
    flash(`🎞 Frame ${frames > 0 ? '+1' : '-1'}`);
  };

  const handleSpeedChange = (s) => {
    setPlaySpeed(s);
    if (videoRef.current) videoRef.current.playbackRate = s;
    flash(`⚡ ${s}x`);
  };

  const handleVolume = (val) => {
    const v = parseFloat(val);
    setVolume(v);
    if (videoRef.current) { videoRef.current.volume = v; videoRef.current.muted = v === 0; }
    setIsMuted(v === 0);
    flash(v === 0 ? '🔇 Muted' : `🔊 ${Math.round(v * 100)}%`);
  };

  const toggleMute = () => {
    const v = videoRef.current; if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
    flash(v.muted ? '🔇 Muted' : '🔊 Unmuted');
  };

  const handlePiP = async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await videoRef.current?.requestPictureInPicture();
      flash('📺 PiP');
    } catch {}
  };

  const toggleLoop = () => {
    const next = !isLooping;
    setIsLooping(next);
    if (videoRef.current) videoRef.current.loop = next;
    flash(next ? '🔁 Loop ON' : '🔁 Loop OFF');
  };

  const setAbPoint = (type) => {
    const t = videoRef.current?.currentTime || 0;
    if (type === 'a') {
      setAbLoop(prev => ({ ...prev, a: t }));
      flash(`🔂 Set Point A @ ${fmtVideoTime(t)}`);
    } else if (type === 'b') {
      setAbLoop(prev => ({ ...prev, b: t }));
      flash(`🔂 Set Point B @ ${fmtVideoTime(t)}`);
    } else {
      setAbLoop({ a: null, b: null });
      flash('🔂 A-B Loop Cleared');
    }
  };

  const cycleFit = () => {
    const modes = ['contain', 'cover', 'fill'];
    const next = modes[(modes.indexOf(fitMode) + 1) % 3];
    setFitMode(next);
    flash(`📐 ${next.toUpperCase()}`);
  };

  const cycleRotation = () => {
    const next = (rotation + 90) % 360;
    setRotation(next);
    flash(`🔄 Rotated ${next}°`);
  };

  const toggleFlip = () => {
    setIsFlipped(!isFlipped);
    flash(!isFlipped ? '↔ Flipped Horizontal' : '↔ Normal Orientation');
  };

  const addBookmark = () => {
    const t = videoRef.current?.currentTime || 0;
    setBookmarks(prev => [...prev.slice(-4), t]);
    flash(`🔖 Bookmark @ ${fmtVideoTime(t)}`);
  };

  const seekToBookmark = (t) => {
    if (videoRef.current) videoRef.current.currentTime = t;
    flash(`🔖 Jumped to ${fmtVideoTime(t)}`);
  };

  const handleSeek = (e) => {
    const v = videoRef.current; if (!v || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    v.currentTime = pct * duration;
  };

  const handleScrubberMouseMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverPos(pct * 100);
    setHoverTime(pct * duration);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      wrapRef.current?.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.();
      setIsFullscreen(false);
    }
    flash('⛶ Fullscreen');
  };

  // ── Keyboard shortcuts ─────────────────────────────────────────────
  React.useEffect(() => {
    const handler = (e) => {
      if (!showHtmlVideo) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      switch (e.code) {
        case 'Space': e.preventDefault(); togglePlay(); break;
        case 'ArrowRight': e.preventDefault(); seek(e.shiftKey ? 30 : 10); break;
        case 'ArrowLeft':  e.preventDefault(); seek(e.shiftKey ? -30 : -10); break;
        case 'ArrowUp':    e.preventDefault(); handleVolume(Math.min(1, volume + 0.1)); break;
        case 'ArrowDown':  e.preventDefault(); handleVolume(Math.max(0, volume - 0.1)); break;
        case 'Comma': stepFrame(-1); break;
        case 'Period': stepFrame(1); break;
        case 'KeyM': toggleMute(); break;
        case 'KeyF': toggleFullscreen(); break;
        case 'KeyL': toggleLoop(); break;
        case 'KeyB': addBookmark(); break;
        case 'KeyP': handlePiP(); break;
        case 'KeyS': captureSnapshot(); break;
        case 'KeyT': setIsTheater(t => !t); break;
        case 'Digit1': handleSpeedChange(0.5); break;
        case 'Digit2': handleSpeedChange(1); break;
        case 'Digit3': handleSpeedChange(1.5); break;
        case 'Digit4': handleSpeedChange(2); break;
        default: break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [showHtmlVideo, volume, duration]);

  // ── Multi-language Subtitles & Audio Tracks fetch ──────────────────
  React.useEffect(() => {
    if (!filePath) return;
    setActiveAudioTrack(null);
    const titleGuess = filePath.split(/[\\/]/).pop() || filePath;
    fetch(`${API}/api/subtitles?title=${encodeURIComponent(titleGuess)}`)
      .then(r => r.json())
      .then(d => {
        if (d?.tracks) setServerSubTracks(d.tracks);
      })
      .catch(() => {});
    if (!filePath.startsWith('http')) {
      fetch(`${API}/api/audio-tracks?file=${encodeURIComponent(filePath)}`)
        .then(r => r.json())
        .then(d => {
          if (d?.tracks) setAudioTracks(d.tracks);
        })
        .catch(() => {});
    } else {
      setAudioTracks([]);
    }
  }, [filePath]);

  // ── Fullscreen change sync ─────────────────────────────────────────
  React.useEffect(() => {
    const h = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  // ── Format time helper ─────────────────────────────────────────────
  function fmtVideoTime(sec) {
    if (!sec || isNaN(sec)) return '0:00';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    return h > 0
      ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`
      : `${m}:${String(s).padStart(2,'0')}`;
  }

  const transformStyle = `rotate(${rotation}deg) scaleX(${isFlipped ? -1 : 1})`;
  const filterStyle = `brightness(${brightness}%) contrast(${contrast}%)`;
  const pct = duration ? (currentTime / duration) * 100 : 0;

  return (
    <div
      className={isMini ? '' : `modal-overlay ${isTheater ? 'theater' : ''}`}
      onClick={isMini ? undefined : onClose}
      style={isMini
        ? { position: 'fixed', right: miniPos.right, bottom: miniPos.bottom, width: 380, maxWidth: '92vw', zIndex: 1350, borderRadius: 16, boxShadow: '0 20px 50px rgba(0,0,0,0.65)', border: '1px solid var(--border2)', background: 'var(--surface)', overflow: 'hidden' }
        : (isTheater ? { padding: 0 } : undefined)
      }
    >
      <div
        ref={wrapRef}
        className={isMini ? 'vp-wrap' : 'modal-content vp-wrap'}
        onClick={e => e.stopPropagation()}
        onMouseMove={resetHideTimer}
        style={isMini
          ? { width: '100%', margin: 0, borderRadius: 16 }
          : (isTheater
              ? { width: '100%', maxWidth: '100%', height: '100vh', borderRadius: 0, display: 'flex', flexDirection: 'column', background: '#030308', margin: 0 }
              : { maxWidth: '960px', width: '95%' })
        }
      >
        {/* ── Header ── */}
        <div
          className="vp-header"
          onMouseDown={onMiniDragStart}
          style={{ ...(isTheater ? { padding: '0.75rem 1.5rem' } : {}), ...(isMini ? { cursor: 'grab', padding: '0.45rem 0.7rem' } : {}) }}
        >
          <span className="vp-title">
            <span className="pulsing" style={{ color: 'var(--accent)' }}>●</span>
            {isOnline ? 'Streaming Online' : fileName}
            {useServerFallback && <span className="badge badge-yellow" style={{ fontSize: '0.65rem' }}>Server Fallback</span>}
            {sleepRemaining !== null && (
              <span className="badge badge-purple" style={{ fontSize: '0.7rem' }}>
                🌙 {Math.floor(sleepRemaining / 60)}m {sleepRemaining % 60}s
              </span>
            )}
          </span>
          <div className="vp-header-actions">
            <button
              type="button"
              className={`btn btn-sm vp-hbtn ${isMini ? 'btn-primary' : 'btn-ghost'}`}
              title={isMini ? 'Expand Player' : 'Mini-Player Mode (keep watching while browsing tabs)'}
              onClick={() => setIsMini(m => !m)}
            >
              {isMini ? '⛶ Expand' : '🗗 Mini'}
            </button>
            {onDownload && isOnline && !ytEmbedUrl && (
              <button className="btn btn-ghost btn-sm vp-hbtn" title="Download" onClick={() => { onDownload(filePath); onClose(); }}>
                ⬇ Download
              </button>
            )}
            <button className={`btn btn-sm vp-hbtn ${isTheater ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setIsTheater(t => !t)} title="Theater Mode (T)">
              {isTheater ? '❖ Normal' : '❖ Theater'}
            </button>
            <button className={`btn btn-sm vp-hbtn ${showSettings ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setShowSettings(s => !s)} title="Settings">
              ⚙ Options
            </button>
            <button className="btn btn-ghost btn-sm vp-hbtn" onClick={onClose} title="Close (Esc)">✕</button>
          </div>
        </div>

        {/* ── Settings Drawer Panel ── */}
        {showSettings && (
          <div className="vp-settings-panel" onClick={e => e.stopPropagation()}>
            <div className="vp-tab-bar">
              {[
                { id: 'general', label: '⚙ General' },
                { id: 'audio',   label: '🔊 Audio Boost & EQ' },
                { id: 'video',   label: '🎨 Image & Rotation' },
                { id: 'subs',    label: '💬 Subtitles' },
              ].map(tab => (
                <button
                  key={tab.id}
                  className={`vp-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="vp-tab-content">
              {activeTab === 'general' && (
                <div className="vp-settings-grid">
                  <div className="vp-setting-row">
                    <label>📐 Fit Mode</label>
                    <div className="vp-fit-btns">
                      {['contain','cover','fill'].map(m => (
                        <button key={m} className={`btn btn-xs ${fitMode === m ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setFitMode(m)}>{m.toUpperCase()}</button>
                      ))}
                    </div>
                  </div>
                  <div className="vp-setting-row">
                    <label>⏱ Sleep Timer</label>
                    <div className="vp-fit-btns">
                      {[null, 15, 30, 45, 60].map(mins => (
                        <button
                          key={mins || 'off'}
                          className={`btn btn-xs ${sleepTimer === mins ? 'btn-primary' : 'btn-ghost'}`}
                          onClick={() => handleSetSleepTimer(mins)}
                        >
                          {mins ? `${mins}m` : 'Off'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="vp-setting-row">
                    <label>🔂 A-B Loop</label>
                    <div className="vp-fit-btns">
                      <button className={`btn btn-xs ${abLoop.a !== null ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setAbPoint('a')}>
                        {abLoop.a !== null ? `A: ${fmtVideoTime(abLoop.a)}` : 'Set A'}
                      </button>
                      <button className={`btn btn-xs ${abLoop.b !== null ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setAbPoint('b')}>
                        {abLoop.b !== null ? `B: ${fmtVideoTime(abLoop.b)}` : 'Set B'}
                      </button>
                      {(abLoop.a !== null || abLoop.b !== null) && (
                        <button className="btn btn-xs btn-ghost" style={{ color: '#f87171' }} onClick={() => setAbPoint('clear')}>
                          Clear A-B
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="vp-setting-row">
                    <label>🔖 Bookmarks</label>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      {bookmarks.length === 0 && <span style={{ color: 'var(--muted)', fontSize: '0.78rem' }}>None — press B to mark</span>}
                      {bookmarks.map((t, i) => (
                        <button key={i} className="btn btn-xs btn-ghost vp-bookmark-btn" onClick={() => seekToBookmark(t)}>
                          {fmtVideoTime(t)}
                        </button>
                      ))}
                      {bookmarks.length > 0 && <button className="btn btn-xs btn-ghost" style={{ color: '#f87171' }} onClick={() => setBookmarks([])}>Clear</button>}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'audio' && (
                <div className="vp-settings-grid">
                  <div className="vp-setting-row">
                    <label>🔊 Audio Boost</label>
                    <input
                      type="range" min="1" max="4" step="0.1"
                      value={audioBoost}
                      onChange={e => handleAudioBoost(e.target.value)}
                      className="vp-range"
                    />
                    <span>{Math.round(audioBoost * 100)}%</span>
                  </div>
                  <div className="vp-setting-row">
                    <label>🎛 Equalizer</label>
                    <div className="vp-fit-btns">
                      {[
                        { id: 'normal', label: 'Normal' },
                        { id: 'bass',   label: 'Bass Boost' },
                        { id: 'vocal',  label: 'Vocal Boost' },
                        { id: 'treble', label: 'Treble Boost' },
                        { id: 'movie',  label: 'Movie Night' },
                      ].map(eq => (
                        <button
                          key={eq.id}
                          className={`btn btn-xs ${eqPreset === eq.id ? 'btn-primary' : 'btn-ghost'}`}
                          onClick={() => handleEqPreset(eq.id)}
                        >
                          {eq.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'video' && (
                <div className="vp-settings-grid">
                  <div className="vp-setting-row">
                    <label>🌟 Brightness</label>
                    <input type="range" min="30" max="200" value={brightness} onChange={e => setBrightness(+e.target.value)} className="vp-range" />
                    <span>{brightness}%</span>
                  </div>
                  <div className="vp-setting-row">
                    <label>🎛 Contrast</label>
                    <input type="range" min="50" max="200" value={contrast} onChange={e => setContrast(+e.target.value)} className="vp-range" />
                    <span>{contrast}%</span>
                  </div>
                  <div className="vp-setting-row">
                    <label>🔄 Orientation</label>
                    <div className="vp-fit-btns">
                      <button className="btn btn-xs btn-ghost" onClick={cycleRotation}>Rotate ({rotation}°)</button>
                      <button className={`btn btn-xs ${isFlipped ? 'btn-primary' : 'btn-ghost'}`} onClick={toggleFlip}>
                        {isFlipped ? '↔ Flipped' : '↔ Normal'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'subs' && (
                <div className="vp-settings-grid">
                  <div className="vp-setting-row">
                    <label>📂 Upload Subtitle</label>
                    <input type="file" accept=".srt,.vtt" onChange={handleSubFileUpload} style={{ fontSize: '0.8rem', color: 'var(--text2)' }} />
                  </div>
                  <div className="vp-setting-row">
                    <label>⏱ Sub Sync Offset</label>
                    <div className="vp-fit-btns" style={{ flexWrap: 'wrap' }}>
                      <button className="btn btn-xs btn-ghost" onClick={() => setSubDelay(d => +(d - 0.5).toFixed(1))}>-0.5s</button>
                      <button className="btn btn-xs btn-ghost" onClick={() => setSubDelay(d => +(d - 0.1).toFixed(1))}>-0.1s</button>
                      <span style={{ fontSize: '0.8rem', color: 'var(--accent)', fontWeight: 700 }}>{subDelay > 0 ? `+${subDelay}s` : `${subDelay}s`}</span>
                      <button className="btn btn-xs btn-ghost" onClick={() => setSubDelay(d => +(d + 0.1).toFixed(1))}>+0.1s</button>
                      <button className="btn btn-xs btn-ghost" onClick={() => setSubDelay(d => +(d + 0.5).toFixed(1))}>+0.5s</button>
                      <button className="btn btn-xs btn-ghost" onClick={() => setSubDelay(0)}>Reset</button>
                    </div>
                  </div>
                  <div className="vp-setting-row">
                    <label>🔤 Subtitle Size</label>
                    <div className="vp-fit-btns">
                      {['small','medium','large'].map(sz => (
                        <button key={sz} className={`btn btn-xs ${subSize === sz ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSubSize(sz)}>
                          {sz.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="vp-setting-row">
                    <label>🎨 Text Color &amp; Edge</label>
                    <div className="vp-fit-btns" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                      {['#ffffff', '#fde047', '#22d3ee', '#34d399', '#f472b6'].map(c => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setSubColor(c)}
                          style={{ width: 20, height: 20, borderRadius: '50%', background: c, border: subColor === c ? '2px solid var(--accent)' : '1px solid rgba(255,255,255,0.3)', cursor: 'pointer' }}
                        />
                      ))}
                      {['shadow', 'outline', 'none'].map(ed => (
                        <button key={ed} className={`btn btn-xs ${subEdge === ed ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSubEdge(ed)}>
                          {ed}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="vp-setting-row">
                    <label>▓ Sub Background</label>
                    <input type="range" min="0" max="1" step="0.1" value={subBgOpacity} onChange={e => setSubBgOpacity(parseFloat(e.target.value))} className="vp-range" />
                    <span>{Math.round(subBgOpacity * 100)}%</span>
                  </div>
                  {audioTracks.length > 0 && (
                    <div className="vp-setting-row">
                      <label>🔊 Audio Language</label>
                      <div className="vp-fit-btns" style={{ flexWrap: 'wrap' }}>
                        {audioTracks.map(tr => (
                          <button
                            key={tr.index}
                            className={`btn btn-xs ${(activeAudioTrack === null ? tr.index === 0 : activeAudioTrack === tr.index) ? 'btn-primary' : 'btn-ghost'}`}
                            onClick={() => setActiveAudioTrack(tr.index)}
                          >
                            {tr.title || tr.language}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="vp-setting-row">
                    <label>🌐 Multi-Lang Subtitles</label>
                    <div className="vp-fit-btns" style={{ flexWrap: 'wrap' }}>
                      <button className={`btn btn-xs ${activeSubLang === '' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setActiveSubLang('')}>Off</button>
                      {serverSubTracks.map(tr => (
                        <button
                          key={tr.langCode}
                          className={`btn btn-xs ${activeSubLang === tr.langCode ? 'btn-primary' : 'btn-ghost'}`}
                          onClick={() => setActiveSubLang(tr.langCode)}
                        >
                          {tr.langLabel}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="vp-shortcut-hint">
              <span>⌨ Shortcuts:</span>
              <span>Space=Play/Pause</span><span>←→=±10s</span><span>Shift+←→=±30s</span>
              <span>,/. = Frame Step</span><span>S=Snapshot</span>
              <span>↑↓=Volume</span><span>M=Mute</span><span>F=Fullscreen</span>
              <span>L=Loop</span><span>B=Bookmark</span><span>T=Theater</span><span>P=PiP</span>
              <span>1-4=Speed</span>
            </div>
          </div>
        )}

        {/* ── Video Display Area ── */}
        <div
          className="vp-video-area"
          style={{ flex: 1, background: '#000', position: 'relative', cursor: showControls ? 'default' : 'none' }}
          onDoubleClick={toggleFullscreen}
        >
          {/* OSD Flash Pill */}
          {osd && <div className="vp-osd">{osd}</div>}

          {/* Subtitles Overlay with custom style */}
          {currentSub && (
            <div className={`vp-subtitles-overlay vp-sub-${subSize}`}>
              <span style={{
                color: subColor,
                background: `rgba(0,0,0,${subBgOpacity})`,
                textShadow: subEdge === 'outline'
                  ? '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000'
                  : subEdge === 'none' ? 'none' : '0 2px 4px rgba(0,0,0,0.9)',
              }}>{currentSub}</span>
            </div>
          )}

          {/* Next-Episode Autoplay Countdown Card */}
          {nextCountdown !== null && nextEpisode && (
            <div style={{
              position: 'absolute', right: 16, bottom: 72, zIndex: 25, maxWidth: 300,
              padding: '0.85rem 1rem', borderRadius: 14, background: 'rgba(15,15,30,0.94)',
              border: '1px solid var(--accent)', boxShadow: '0 12px 32px rgba(0,0,0,0.65)',
            }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--accent2)', textTransform: 'uppercase', marginBottom: 4 }}>
                ⏭ Up Next in {nextCountdown}s
              </div>
              <div style={{ fontSize: '0.84rem', fontWeight: 700, marginBottom: '0.65rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {nextEpisode.name}
              </div>
              <div style={{ display: 'flex', gap: '0.45rem' }}>
                <button className="btn btn-xs btn-primary" onClick={() => { cancelNextEpisode(); onSelectFile?.(nextEpisode.path); }}>▶ Play Now</button>
                <button className="btn btn-xs btn-ghost" onClick={cancelNextEpisode}>✕ Cancel</button>
              </div>
            </div>
          )}

          {ytEmbedUrl && !useServerFallback ? (
            <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', justifyContent: 'center' }}>
              <iframe
                src={ytEmbedUrl}
                frameBorder="0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                style={{ width: '100%', height: isTheater ? 'calc(100vh - 100px)' : undefined, aspectRatio: isTheater ? undefined : '16/9', background: '#000', border: 'none' }}
              />
              <div style={{ padding: '0.75rem', background: '#0a0a14', textAlign: 'center', borderTop: '1px solid rgba(255,255,255,0.06)', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.8rem', color: 'var(--text2)' }}>⚠️ Blocked?</span>
                <button className="btn btn-xs btn-primary" onClick={() => setUseServerFallback(true)}>⚡ Stream via Server</button>
              </div>
            </div>
          ) : (
            <video
              key={useServerFallback ? 'fallback' : `normal-${activeAudioTrack ?? 'default'}`}
              ref={videoRef}
              autoPlay
              style={{
                width: '100%',
                height: isTheater ? 'calc(100vh - 160px)' : undefined,
                maxHeight: isTheater ? undefined : '65vh',
                background: '#000',
                objectFit: fitMode,
                filter: filterStyle,
                transform: transformStyle,
                display: 'block',
              }}
              onLoadedMetadata={onLoaded}
              onTimeUpdate={onTimeUpdate}
              onPlay={onPlayPause}
              onPause={onPlayPause}
              onEnded={handleVideoEnded}
              onClick={togglePlay}
            >
              <source
                src={useServerFallback
                  ? `${API}/api/stream-youtube?url=${encodeURIComponent(filePath)}`
                  : (activeAudioTrack !== null && !filePath.startsWith('http')
                      ? `${API}/api/stream-with-audio?file=${encodeURIComponent(filePath)}&track=${activeAudioTrack}`
                      : streamUrl)}
                type="video/mp4"
              />
              {serverSubTracks.map((tr) => (
                <track
                  key={tr.langCode}
                  kind="subtitles"
                  src={`${API}${tr.url}`}
                  srcLang={tr.langCode}
                  label={tr.langLabel}
                  default={activeSubLang === tr.langCode}
                />
              ))}
            </video>
          )}
        </div>

        {/* ── Custom Controls (HTML video only) ── */}
        {showHtmlVideo && (
          <div className={`vp-controls ${!showControls && isPlaying ? 'vp-controls-hidden' : ''}`}>
            {/* Progress Scrubber with Hover Tooltip */}
            <div
              className="vp-progress-wrap"
              onClick={handleSeek}
              onMouseMove={handleScrubberMouseMove}
              onMouseLeave={() => setHoverTime(null)}
              title="Click to seek"
            >
              {hoverTime !== null && (
                <div className="vp-hover-tooltip" style={{ left: `${hoverPos}%` }}>
                  {fmtVideoTime(hoverTime)}
                </div>
              )}
              <div className="vp-progress-bg">
                <div className="vp-progress-buffered" style={{ width: `${buffered}%` }} />

                {/* A-B Loop markers */}
                {abLoop.a !== null && (
                  <div className="vp-ab-marker vp-ab-a" style={{ left: `${(abLoop.a / duration) * 100}%` }} title={`Loop A: ${fmtVideoTime(abLoop.a)}`}>A</div>
                )}
                {abLoop.b !== null && (
                  <div className="vp-ab-marker vp-ab-b" style={{ left: `${(abLoop.b / duration) * 100}%` }} title={`Loop B: ${fmtVideoTime(abLoop.b)}`}>B</div>
                )}
                {abLoop.a !== null && abLoop.b !== null && (
                  <div
                    className="vp-ab-highlight"
                    style={{
                      left: `${(abLoop.a / duration) * 100}%`,
                      width: `${((abLoop.b - abLoop.a) / duration) * 100}%`
                    }}
                  />
                )}

                {/* Bookmarks */}
                {bookmarks.map((t, i) => (
                  <div key={i} className="vp-bookmark-marker" style={{ left: `${(t / duration) * 100}%` }} title={fmtVideoTime(t)} />
                ))}

                <div className="vp-progress-fill" style={{ width: `${pct}%` }}>
                  <div className="vp-progress-thumb" />
                </div>
              </div>
              <div className="vp-time-row">
                <span>{fmtVideoTime(currentTime)}</span>
                <span>{fmtVideoTime(duration)}</span>
              </div>
            </div>

            {/* Main Control Row */}
            <div className="vp-ctrl-row">
              {/* Left Group */}
              <div className="vp-ctrl-group">
                <button className="vp-btn" onClick={togglePlay} title="Play/Pause (Space)">
                  {isPlaying ? '⏸' : '▶'}
                </button>
                <button className="vp-btn" onClick={() => seek(-10)} title="Rewind 10s (←)">⏪</button>
                <button className="vp-btn" onClick={() => seek(30)} title="Forward 30s (Shift+→)">⏩</button>
                <button className="vp-btn" onClick={() => stepFrame(-1)} title="Prev Frame (,)">⏮</button>
                <button className="vp-btn" onClick={() => stepFrame(1)} title="Next Frame (.)">⏭</button>
                <div className="vp-volume-wrap">
                  <button className="vp-btn" onClick={toggleMute} title="Mute (M)">
                    {isMuted || volume === 0 ? '🔇' : volume < 0.5 ? '🔉' : '🔊'}
                  </button>
                  <input
                    type="range" min="0" max="1" step="0.05" value={isMuted ? 0 : volume}
                    onChange={e => handleVolume(e.target.value)}
                    className="vp-range vp-vol-range"
                    title="Volume (↑↓)"
                  />
                </div>
                <span className="vp-time-badge">{fmtVideoTime(currentTime)} / {fmtVideoTime(duration)}</span>
              </div>

              {/* Right Group */}
              <div className="vp-ctrl-group">
                {/* Speed buttons */}
                <div className="vp-speed-group">
                  {[0.5, 1, 1.25, 1.5, 2].map(s => (
                    <button
                      key={s}
                      className={`vp-speed-btn ${playSpeed === s ? 'active' : ''}`}
                      onClick={() => handleSpeedChange(s)}
                      title={`Speed ${s}x`}
                    >
                      {s === 1 ? '1x' : `${s}x`}
                    </button>
                  ))}
                </div>

                <button className="vp-btn" onClick={captureSnapshot} title="Capture Snapshot PNG (S)">📸</button>
                <button className={`vp-btn ${isLooping ? 'vp-btn-active' : ''}`} onClick={toggleLoop} title="Loop (L)">🔁</button>
                <button className="vp-btn" onClick={addBookmark} title="Bookmark (B)">🔖</button>
                <button className="vp-btn" onClick={cycleFit} title="Fit Mode">📐</button>
                {document.pictureInPictureEnabled && (
                  <button className="vp-btn" onClick={handlePiP} title="Picture-in-Picture (P)">📺</button>
                )}
                <button className="vp-btn" onClick={toggleFullscreen} title="Fullscreen (F)">
                  {isFullscreen ? '⛶' : '⛶'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


// ── MovieCard ─────────────────────────────────────────────────────────────────
const INDUSTRY_COLORS = {
  Hollywood:              { badge: '#6366f1', bg: 'linear-gradient(160deg,#12122a,#1a1a3e)' },
  Bollywood:              { badge: '#f59e0b', bg: 'linear-gradient(160deg,#1a0a00,#2d1500)' },
  Kollywood:              { badge: '#10b981', bg: 'linear-gradient(160deg,#001a12,#003322)' },
  Tollywood:              { badge: '#f97316', bg: 'linear-gradient(160deg,#1a0800,#2d1200)' },
  Mollywood:              { badge: '#06b6d4', bg: 'linear-gradient(160deg,#001a20,#003040)' },
  Malayalam:              { badge: '#06b6d4', bg: 'linear-gradient(160deg,#001a20,#003040)' },
  Kannada:                { badge: '#facc15', bg: 'linear-gradient(160deg,#1a1400,#2d2500)' },
  Dubbed:                 { badge: '#a78bfa', bg: 'linear-gradient(160deg,#0e0020,#1c0040)' },
  'Telugu Dubbed':        { badge: '#fb923c', bg: 'linear-gradient(160deg,#1a0800,#2d1200)' },
  'Tamil Unofficial Dubbed':{ badge: '#f472b6', bg: 'linear-gradient(160deg,#1a0012,#300025)' },
  'Telugu Unofficial Dubbed':{ badge: '#e879f9', bg: 'linear-gradient(160deg,#16001a,#280035)' },
  'Tamil Series':         { badge: '#34d399', bg: 'linear-gradient(160deg,#001a10,#003020)' },
  'Telugu Series':        { badge: '#f59e0b', bg: 'linear-gradient(160deg,#1a0a00,#2d1500)' },
  'Malayalam Series':     { badge: '#22d3ee', bg: 'linear-gradient(160deg,#001825,#003045)' },
  'Kannada Series':       { badge: '#fbbf24', bg: 'linear-gradient(160deg,#1a1200,#2d2000)' },
  Japanese:               { badge: '#ef4444', bg: 'linear-gradient(160deg,#1a0404,#300808)' },
  Chinese:                { badge: '#dc2626', bg: 'linear-gradient(160deg,#1a0400,#300800)' },
  Korean:                 { badge: '#a855f7', bg: 'linear-gradient(160deg,#0c0020,#180040)' },
};

// Quality badge colors
const QUALITY_COLORS = {
  '480p':  { bg: '#1d4ed8', text: '#93c5fd' },
  '720p':  { bg: '#047857', text: '#6ee7b7' },
  '1080p': { bg: '#7c3aed', text: '#c4b5fd' },
  '4K':    { bg: '#b45309', text: '#fcd34d' },
  '2160p': { bg: '#b45309', text: '#fcd34d' },
  'Unknown': { bg: '#374151', text: '#9ca3af' },
};

// Source type short labels
const SOURCE_SHORT = {
  'WEB-DL': 'WEB-DL', 'WEBRip': 'WEBRip', 'CAMRip': 'CAM', 'HDRip': 'HDR',
  'BluRay': 'BLU', 'HDCAM': 'HDCAM', 'DVDRip': 'DVD', 'DVDScr': 'SCR',
};

// Quality Picker & Collection Modal — shown when user clicks a movie or collection card
function QualityPickerModal({ movie, onClose, onDownload, onDownloadSelected }) {
  const [files, setFiles] = useState([]);
  const [movies, setMovies] = useState([]);
  const [isCollection, setIsCollection] = useState(false);
  const [collectionTitle, setCollectionTitle] = useState('');
  const [poster, setPoster] = useState(movie.posterUrl || null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);

  useEffect(() => {
    setLoading(true);
    fetch(`${API}/api/movie-files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ movieUrl: movie.downloadUrl, title: movie.cleanTitle || movie.title })
    })
      .then(r => r.json())
      .then(d => {
        if (d.success) {
          setIsCollection(!!d.isCollection);
          setCollectionTitle(d.collectionTitle || '');
          setMovies(d.movies || []);
          const fetchedFiles = d.files || [];
          setFiles(fetchedFiles);
          if (d.poster) setPoster(d.poster);
          // Pre-select all files by default
          setSelectedIds(fetchedFiles.map(f => f.id || f.viewPageUrl));
        } else setError(d.error || 'Failed to load files');
        setLoading(false);
      })
      .catch(e => { setError(e.message); setLoading(false); });
  }, [movie.downloadUrl]);

  const handleToggleSelect = (id) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleToggleSelectAll = () => {
    if (selectedIds.length === files.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(files.map(f => f.id || f.viewPageUrl));
    }
  };

  const handleDownloadClick = (viewPageUrl) => {
    onClose();                  // close the modal
    onDownload(viewPageUrl);    // switch to downloader tab + inspect
  };

  const handleDownloadSelectedClick = () => {
    const selectedItems = files.filter(f => selectedIds.includes(f.id || f.viewPageUrl));
    if (!selectedItems.length) return;
    onClose();
    if (onDownloadSelected) {
      onDownloadSelected(selectedItems);
    } else if (selectedItems.length === 1) {
      onDownload(selectedItems[0].viewPageUrl);
    } else {
      onDownload(movie.downloadUrl, selectedItems);
    }
  };

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(10px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '1.5rem',
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--surface2)',
        border: '1px solid var(--border)',
        borderRadius: 20, padding: '2rem',
        width: '100%', maxWidth: 920,
        maxHeight: '90vh', overflowY: 'auto',
        boxShadow: '0 30px 80px rgba(0,0,0,0.7)',
      }}>
        {/* Header */}
        <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'flex-start', marginBottom: '1.5rem' }}>
          {poster && (
            <img src={poster} alt={movie.cleanTitle}
              onError={e => { e.target.style.display='none'; }}
              style={{ width: 100, height: 148, objectFit: 'cover', borderRadius: 12, flexShrink: 0, border: '1px solid var(--border)', boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }} />
          )}
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: '1.4rem', color: 'var(--text)', lineHeight: 1.3, marginBottom: '0.45rem', fontFamily: "'Outfit', sans-serif" }}>
              {movie.cleanTitle || movie.title}
            </div>
            {isCollection && (
              <span className="badge badge-cyan" style={{ marginBottom: '0.5rem', fontSize: '0.82rem', padding: '0.3rem 0.75rem' }}>📦 Collection Folder ({movies.length} movies)</span>
            )}
            <div style={{ fontSize: '0.85rem', color: 'var(--muted)', marginBottom: '0.4rem' }}>{movie.year} · {movie.industry}</div>
            <div style={{ fontSize: '0.82rem', color: 'var(--accent2)', fontWeight: 600 }}>
              {isCollection ? 'Select the movies/files to download with checkboxes below:' : '⬇ Select files or click a quality to download'}
            </div>
          </div>
          <button onClick={onClose} style={{ background: 'rgba(255,255,255,0.06)', border: 'none', borderRadius: '50%', color: 'var(--text2)', cursor: 'pointer', fontSize: '1.2rem', width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
        </div>

        {/* Content */}
        {loading && (
          <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--muted)' }}>
            <div style={{ fontSize: '2.2rem', animation: 'spin 1.2s linear infinite', display: 'inline-block', marginBottom: '0.85rem' }}>⟳</div>
            <div style={{ fontSize: '0.95rem', fontWeight: 600 }}>Fetching download options &amp; collection items…</div>
          </div>
        )}
        {error && <div style={{ color: '#f87171', fontSize: '0.95rem', padding: '1.5rem', textAlign: 'center', background: 'rgba(248,113,113,0.1)', borderRadius: 12 }}>⚠ {error}</div>}
        {!loading && !error && files.length === 0 && (
          <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--muted)', fontSize: '0.92rem' }}>No download files found yet. The movie or collection may be unavailable.</div>
        )}

        {!loading && !error && files.length > 0 && (
          <>
            {/* Selection Toolbar */}
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: '0.85rem 1.1rem', background: 'var(--surface3)', borderRadius: 10,
              marginBottom: '1rem', border: '1px solid var(--border)'
            }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', cursor: 'pointer', fontSize: '0.92rem', fontWeight: 700, color: 'var(--text)' }}>
                <input
                  type="checkbox"
                  checked={selectedIds.length === files.length && files.length > 0}
                  onChange={handleToggleSelectAll}
                  style={{ width: 20, height: 20, cursor: 'pointer', accentColor: 'var(--accent)' }}
                />
                <span>Select All ({files.length} items)</span>
              </label>
              <span className="badge badge-green" style={{ fontSize: '0.85rem', padding: '0.3rem 0.75rem' }}>{selectedIds.length} selected</span>
            </div>

            {/* Render items grouped by movie if collection, or single list */}
            {isCollection && movies.length > 0 ? (
              movies.map((m, mi) => (
                <div key={mi} style={{ marginBottom: '1.25rem', background: 'rgba(255,255,255,0.02)', padding: '1rem 1.1rem', borderRadius: 12, border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--accent)', marginBottom: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.45rem', fontFamily: "'Outfit', sans-serif" }}>
                    <span>🎬</span> {m.movieTitle}
                  </div>
                  {m.files && m.files.length > 0 ? m.files.map((f, i) => {
                    const itemId = f.id || f.viewPageUrl;
                    const isChecked = selectedIds.includes(itemId);
                    const qc = QUALITY_COLORS[f.quality] || QUALITY_COLORS.Unknown;
                    return (
                      <div key={i} style={{
                        display: 'flex', alignItems: 'center', gap: '0.85rem',
                        padding: '0.75rem 1rem', borderRadius: 10,
                        background: isChecked ? 'rgba(124,106,247,0.14)' : 'var(--surface3)',
                        border: `1px solid ${isChecked ? 'var(--accent)' : 'var(--border)'}`,
                        marginBottom: '0.5rem', transition: 'all 0.15s',
                      }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleSelect(itemId)}
                          style={{ width: 20, height: 20, cursor: 'pointer', accentColor: 'var(--accent)' }}
                        />
                        <div style={{
                          padding: '0.3rem 0.65rem', borderRadius: 6, fontWeight: 900, fontSize: '0.82rem',
                          background: qc.bg, color: qc.text, minWidth: 60, textAlign: 'center', flexShrink: 0,
                        }}>{f.quality}</div>
                        <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => handleToggleSelect(itemId)}>
                          <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text)', lineHeight: 1.4, wordBreak: 'break-word' }}>
                            {f.filename}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          style={{ padding: '0.4rem 0.8rem', fontSize: '0.78rem' }}
                          onClick={() => handleDownloadClick(f.filePageUrl || f.viewPageUrl)}
                        >
                          ▶ Inspect
                        </button>
                      </div>
                    );
                  }) : (
                    <div style={{ fontSize: '0.82rem', color: 'var(--muted)', padding: '0.5rem 0.85rem', fontStyle: 'italic' }}>⚠ No files found for this movie</div>
                  )}
                </div>
              ))
            ) : (
              /* Single Movie files list */
              files.map((f, i) => {
                const itemId = f.id || f.viewPageUrl;
                const isChecked = selectedIds.includes(itemId);
                const qc = QUALITY_COLORS[f.quality] || QUALITY_COLORS.Unknown;
                return (
                  <div key={i} style={{
                    display: 'flex', alignItems: 'center', gap: '0.85rem',
                    padding: '0.85rem 1.1rem', borderRadius: 12,
                    border: `1px solid ${isChecked ? 'var(--accent)' : 'var(--border)'}`,
                    background: isChecked ? 'rgba(124,106,247,0.14)' : 'var(--surface3)',
                    marginBottom: '0.6rem', transition: 'all 0.18s',
                  }}>
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => handleToggleSelect(itemId)}
                      style={{ width: 20, height: 20, cursor: 'pointer', accentColor: 'var(--accent)' }}
                    />
                    <div style={{
                      padding: '0.35rem 0.75rem', borderRadius: 6, fontWeight: 900, fontSize: '0.85rem',
                      background: qc.bg, color: qc.text, minWidth: 64, textAlign: 'center', flexShrink: 0,
                    }}>{f.quality}</div>
                    <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => handleToggleSelect(itemId)}>
                      <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text)', lineHeight: 1.4, wordBreak: 'break-word' }}>
                        {f.source && <span style={{ color: 'var(--text2)', marginRight: '0.45rem', fontSize: '0.8rem' }}>[{f.source}]</span>}
                        {f.filename}
                      </div>
                      <div style={{ display: 'flex', gap: '0.85rem', marginTop: '0.2rem' }}>
                        {f.size && <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>💾 {f.size}</span>}
                        {f.hits > 0 && <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>⬇ {f.hits.toLocaleString()} downloads</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      style={{ padding: '0.4rem 0.8rem', fontSize: '0.78rem' }}
                      onClick={() => handleDownloadClick(f.filePageUrl || f.viewPageUrl || f.id)}
                    >
                      ▶ Inspect
                    </button>
                  </div>
                );
              })
            )}

            {/* Action Bar */}
            <div style={{ marginTop: '1.5rem', display: 'flex', gap: '1rem', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-success"
                disabled={selectedIds.length === 0}
                style={{ flex: 1, padding: '0.85rem 1.5rem', fontSize: '1rem', fontWeight: 800, borderRadius: 12 }}
                onClick={handleDownloadSelectedClick}
              >
                ⬇ Download Selected ({selectedIds.length})
              </button>
              <button type="button" className="btn btn-ghost" onClick={onClose} style={{ borderRadius: 12, padding: '0.85rem 1.5rem' }}>
                Cancel
              </button>
            </div>
          </>
        )}

        {/* Footer — open in browser as secondary option */}
        <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border)', textAlign: 'center' }}>
          <a href={movie.downloadUrl} target="_blank" rel="noopener noreferrer"
            style={{ fontSize: '0.78rem', color: 'var(--muted)', textDecoration: 'none', opacity: 0.75 }}
            onClick={e => e.stopPropagation()}>
            🌐 Open folder link in web browser ↗
          </a>
        </div>
      </div>
    </div>
  );
}

function isCleanPosterUrl(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('http')) return false;
  const lower = url.toLowerCase();
  // Reject icons/logos/banners/tracking pixels
  if (/logo|icon|banner|flag|sprite|avatar|profile|background|hero|1x1|pixel/i.test(lower)) return false;
  return true;
}

// ── PosterWithBackups ────────────────────────────────────────────────────────
function PosterWithBackups({ candidates = [], title, hue, hue2, isVisible = true, industry = '', year = '', wikiUrl = '', movieId = '', hideInnerHeader = false }) {
  const [imgErrCount, setImgErrCount] = useState(0);
  const [backupPoster, setBackupPoster] = useState(null);

  // Reset poster state whenever the movie identity changes
  useEffect(() => {
    setImgErrCount(0);
    setBackupPoster(null);
  }, [movieId, title, year]);

  const list = useMemo(() => {
    const combined = candidates.filter(isCleanPosterUrl);
    if (backupPoster && isCleanPosterUrl(backupPoster)) combined.push(backupPoster);
    return Array.from(new Set(combined));
  }, [candidates, backupPoster]);

  const currentPoster = list[imgErrCount] || null;

  useEffect(() => {
    if (imgErrCount >= list.length - (backupPoster ? 1 : 0) && !backupPoster && isVisible) {
      let cancelled = false;
      if (title || wikiUrl) {
        fetch(`${API}/api/movie-poster?title=${encodeURIComponent(title || '')}&wikiUrl=${encodeURIComponent(wikiUrl || '')}&industry=${encodeURIComponent(industry || '')}&year=${encodeURIComponent(year || '')}`)
          .then(r => r.json())
          .then(d => {
            if (!cancelled && d.posterUrl && isCleanPosterUrl(d.posterUrl)) {
              setBackupPoster(d.posterUrl);
            }
          })
          .catch(() => {});
      }
      return () => { cancelled = true; };
    }
  }, [imgErrCount, list.length, backupPoster, isVisible, title, wikiUrl, industry, year]);

  const hue3 = (hue + 120) % 360;
  const words = (title || '').split(' ');
  const fontSize = words.length > 5 ? '0.85rem' : words.length > 3 ? '0.98rem' : '1.15rem';

  if (currentPoster) {
    return (
      <img src={currentPoster} alt={title}
        loading="lazy" decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setImgErrCount(prev => prev + 1)}
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
      />
    );
  }

  return (
    <div style={{
      width: '100%', height: '100%', position: 'relative', overflow: 'hidden',
      background: `linear-gradient(160deg, hsl(${hue},45%,8%) 0%, hsl(${hue2},55%,16%) 50%, hsl(${hue3},40%,10%) 100%)`,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between',
      padding: '1.2rem 0.9rem', userSelect: 'none',
      boxShadow: 'inset 0 0 25px rgba(0,0,0,0.8)'
    }}>
      {/* Decorative film strip borders */}
      <div style={{ position:'absolute', left:0, top:0, bottom:0, width:8, background:'repeating-linear-gradient(to bottom,rgba(0,0,0,0.8) 0,rgba(0,0,0,0.8) 6px,rgba(255,255,255,0.06) 6px,rgba(255,255,255,0.06) 12px)' }} />
      <div style={{ position:'absolute', right:0, top:0, bottom:0, width:8, background:'repeating-linear-gradient(to bottom,rgba(0,0,0,0.8) 0,rgba(0,0,0,0.8) 6px,rgba(255,255,255,0.06) 6px,rgba(255,255,255,0.06) 12px)' }} />
      <div style={{ position:'absolute', width:150, height:150, borderRadius:'50%', background:`radial-gradient(ellipse, hsla(${hue2},70%,50%,0.22) 0%, transparent 70%)`, pointerEvents:'none' }} />

      {/* Top Header Badge — hidden when outer card already renders industry/year badges */}
      {!hideInnerHeader ? (
        <div style={{ zIndex: 2, display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
          <span style={{ fontSize: '0.62rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.12em', color: `hsl(${hue2}, 80%, 75%)`, background: 'rgba(0,0,0,0.4)', padding: '0.2rem 0.5rem', borderRadius: 999, border: '1px solid rgba(255,255,255,0.1)' }}>
            {industry || 'Cinema'}
          </span>
          {year && (
            <span style={{ fontSize: '0.62rem', fontWeight: 800, color: 'rgba(255,255,255,0.75)', background: 'rgba(0,0,0,0.4)', padding: '0.2rem 0.5rem', borderRadius: 999 }}>
              {year}
            </span>
          )}
        </div>
      ) : (
        <div style={{ height: 22 }} />
      )}

      {/* Main Title Centerpiece */}
      <div style={{ textAlign: 'center', zIndex: 2, padding: '0.5rem 0.2rem' }}>
        <div style={{ fontSize: '1.8rem', opacity: 0.35, marginBottom: '0.5rem', filter: `drop-shadow(0 0 10px hsla(${hue2},80%,60%,0.5))` }}>🎬</div>
        <div style={{
          fontFamily: "'Outfit', sans-serif", fontWeight: 900, fontSize, color: '#fff',
          lineHeight: 1.2, letterSpacing: '-0.02em',
          textShadow: `0 2px 12px rgba(0,0,0,0.9), 0 0 25px hsla(${hue2},80%,60%,0.4)`,
        }}>
          {title}
        </div>
      </div>

      {/* Bottom Footer Badge */}
      <div style={{ zIndex: 2, textAlign: 'center', width: '100%' }}>
        <span style={{ fontSize: '0.58rem', fontWeight: 800, letterSpacing: '0.15em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.45)' }}>
          CineVault • Official Release
        </span>
      </div>
    </div>
  );
}

const MovieCard = memo(function MovieCard({
  movie, year, onClickCard,
  isDownloaded = false, isInWatchlist = false, isWatched = false,
  onQuickGet, onQuickQueue, onQuickTrailer, onQuickWatchlist, onToggleWatched,
}) {
  const [isVisible, setIsVisible] = useState(false);
  const cardRef = useRef(null);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') { setIsVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setIsVisible(true); observer.disconnect(); }
    }, { rootMargin: '300px' });
    if (cardRef.current) observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, []);

  const candidatePosters = useMemo(() => {
    const list = [];
    if (movie.posterUrl && isCleanPosterUrl(movie.posterUrl)) {
      list.push(movie.posterUrl);
    }
    return list;
  }, [movie.posterUrl]);

  const INDUSTRY_COLORS = {
    Kollywood: { bg: 'linear-gradient(135deg,#1e1b4b,#311042)', badge: 'var(--accent)' },
    Tollywood: { bg: 'linear-gradient(135deg,#064e3b,#111827)', badge: 'var(--green2)' },
    Mollywood: { bg: 'linear-gradient(135deg,#1c1917,#0f172a)', badge: 'var(--orange)' },
    Bollywood: { bg: 'linear-gradient(135deg,#581c87,#1e1b4b)', badge: 'var(--pink)' },
    Hollywood: { bg: 'linear-gradient(135deg,#0f172a,#1e1b4b)', badge: 'var(--cyan)' },
  };

  const theme = INDUSTRY_COLORS[movie.industry] || INDUSTRY_COLORS.Hollywood;
  const hue = [...(movie.cleanTitle || movie.title || 'X')].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  const hue2 = (hue + 55) % 360;
  const words = (movie.cleanTitle || movie.title || '').split(' ');

  return (
    <div ref={cardRef} className="movie-card" style={{ cursor: 'pointer' }} onClick={() => onClickCard(movie)}>
      <div className="movie-poster" style={{ background: theme.bg, aspectRatio: '2/3', position: 'relative', overflow: 'hidden' }}>
        <PosterWithBackups candidates={candidatePosters} title={movie.cleanTitle || movie.title} hue={hue} hue2={hue2} isVisible={isVisible} industry={movie.industry} year={movie.year} wikiUrl={movie.wikiUrl || ''} movieId={movie.id || movie.downloadUrl || movie.wikiUrl || movie.title} hideInnerHeader={Boolean(movie.industry || movie.year)} />
        <div className="poster-overlay" />
        <div className="poster-top-row">
          {movie.industry && (
            <span className="poster-badge" style={{ background: theme.badge }} title={movie.industry}>{movie.industry}</span>
          )}
          {movie.year && (
            <span className="poster-date-badge">{movie.year}</span>
          )}
        </div>
        {(isDownloaded || isInWatchlist || isWatched) && (
          <div className="cv-ribbon-stack">
            {isDownloaded && <span className="cv-ribbon cv-ribbon-downloaded">⬇ Downloaded</span>}
            {isInWatchlist && <span className="cv-ribbon cv-ribbon-watchlist">⭐ Watchlist</span>}
            {isWatched && <span className="cv-ribbon cv-ribbon-watched">✓ Watched</span>}
          </div>
        )}
        <div className="cv-card-hover-overlay">
          <div className="cv-card-hover-chips">
            {movie.rating && <span className="cv-card-hover-chip">★ {movie.rating}</span>}
            {movie.year && <span className="cv-card-hover-chip">{movie.year}</span>}
            {movie.language && <span className="cv-card-hover-chip">{movie.language}</span>}
            {movie.quality && <span className="cv-card-hover-chip">{movie.quality}</span>}
          </div>
          <div className="cv-card-quick-actions" onClick={e => e.stopPropagation()}>
            {onQuickGet && movie.downloadUrl && (
              <button type="button" className="cv-card-quick-btn" title="Get Links / Download" onClick={() => onQuickGet(movie)}>⬇</button>
            )}
            {onQuickQueue && movie.downloadUrl && (
              <button type="button" className="cv-card-quick-btn" title="Add to Download Queue" onClick={() => onQuickQueue(movie)}>➕</button>
            )}
            {onQuickTrailer && (
              <button type="button" className="cv-card-quick-btn" title="Watch Trailer" onClick={() => onQuickTrailer(movie)}>▶</button>
            )}
            {onQuickWatchlist && (
              <button type="button" className={`cv-card-quick-btn ${isInWatchlist ? 'active' : ''}`} title={isInWatchlist ? 'In Watchlist' : 'Add to Watchlist'} onClick={() => onQuickWatchlist(movie)}>⭐</button>
            )}
            {onToggleWatched && (
              <button type="button" className={`cv-card-quick-btn ${isWatched ? 'active' : ''}`} title={isWatched ? 'Watched' : 'Mark as Watched'} onClick={() => onToggleWatched(movie)}>✓</button>
            )}
          </div>
        </div>
        <div className="poster-bottom-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <span className="source-badge" data-src={movie.studio?.includes('IsaiDub') ? 'isaidub' : movie.studio?.includes('MoviesDada') ? 'moviesdada' : 'isaimini'}>
            {movie.studio?.includes('IsaiDub') ? 'ISAIDUB' : movie.studio?.includes('MoviesDada') ? 'MOVIESDADA' : 'ISAIMINI'}
          </span>
          {movie.wikiUrl && <a className="wiki-link" href={movie.wikiUrl} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>Wiki ↗</a>}
        </div>
      </div>

      <div className="movie-info">
        <div className="movie-title" style={{ fontSize: words.length > 5 ? '0.82rem' : undefined }}>{movie.cleanTitle || movie.title}</div>
        {movie.studio && movie.studio !== 'Isaimini Catalog' && movie.studio !== 'IsaiDub Catalog' && movie.studio !== 'MoviesDada Catalog' && (
          <div className="movie-studio">🏢 {movie.studio}</div>
        )}
        {movie.cast && movie.cast !== 'Catalog Movie' && (
          <div className="movie-cast" title={movie.cast}>👥 {movie.cast}</div>
        )}
      </div>
    </div>
  );
}); // end memo(MovieCard)

// ── MovieDetailsModal ─────────────────────────────────────────────────────────
function MovieDetailsModal(props) {
  if (!props.movie) return null;
  return <MovieDetailsModalInner key={props.movie.id || props.movie.downloadUrl || props.movie.title} {...props} />;
}

function MovieDetailsModalInner({ movie, onClose, onFindDownloads, onTrailer, trailerLoading, setTab, startDownloadRequest }) {

  const isIsaiminiMovie = !!movie.downloadUrl;
  const [showQuality, setShowQuality] = useState(false);
  const isCollectionCard = /collection|duology|trilogy|quadrilogy|pentalogy|anthology/i.test(movie.title || '') || /collection|duology|trilogy|quadrilogy|pentalogy|anthology/i.test(movie.downloadUrl || '');
  const [details, setDetails] = useState({
    name: isCollectionCard ? (movie.title || movie.cleanTitle) : (movie.cleanTitle || movie.title || ''),
    releaseDate: movie.releaseDate || movie.year || '',
    language: movie.industry || '',
    genre: '',
    cast: movie.cast !== 'Catalog Movie' ? movie.cast : '',
    duration: '',
    overview: ''
  });
  const [loading, setLoading] = useState(true);

  // Generate theme colors based on title char codes
  const hue = [...(movie.cleanTitle || movie.title || 'X')].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  const hue2 = (hue + 55) % 360;
  const accentColor = `hsl(${hue2}, 75%, 65%)`;

  // Fetch extended metadata from server
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const queryTitle = movie.cleanTitle || movie.title;
    fetch(`${API}/api/movie-info?url=${encodeURIComponent(movie.downloadUrl || '')}&title=${encodeURIComponent(queryTitle || '')}&year=${movie.year || ''}&industry=${movie.industry || ''}`)
      .then(r => r.json())
      .then(d => {
        if (!cancelled && d.success && d.metadata) {
          setDetails(prev => ({
            ...prev,
            name: d.metadata.name || prev.name,
            releaseDate: d.metadata.releaseDate || prev.releaseDate,
            language: d.metadata.language || prev.language,
            genre: d.metadata.genre || prev.genre,
            cast: d.metadata.cast || prev.cast,
            duration: d.metadata.duration || prev.duration,
            overview: d.metadata.overview || prev.overview
          }));
        }
      })
      .catch(e => console.error('Error fetching extended info:', e))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [movie]);

  // Get source label and color
  let sourceLabel = 'Unknown';
  let sourceBadgeStyle = {};
  if (movie.studio?.includes('IsaiDub')) {
    sourceLabel = 'IsaiDub';
    sourceBadgeStyle = { background: 'rgba(245,158,11,0.2)', color: '#fcd34d', borderColor: 'rgba(245,158,11,0.4)' };
  } else if (movie.studio?.includes('MoviesDada')) {
    sourceLabel = 'MoviesDada';
    sourceBadgeStyle = { background: 'rgba(16,185,129,0.2)', color: '#6ee7b7', borderColor: 'rgba(16,185,129,0.4)' };
  } else {
    sourceLabel = 'Isaimini18';
    sourceBadgeStyle = { background: 'rgba(124,106,247,0.2)', color: '#c4b5fd', borderColor: 'rgba(124,106,247,0.4)' };
  }

  // Deduce poster candidates
  const posterCandidates = [];
  if (movie.posterUrl) {
    posterCandidates.push(movie.posterUrl);
    if (!movie.posterUrl.endsWith('.jpg') && !movie.posterUrl.endsWith('.png')) {
      posterCandidates.push(`${movie.posterUrl}.jpg`);
      posterCandidates.push(`${movie.posterUrl}.png`);
    }
  }
  const rawTitle = (movie.title || '').trim().replace(/\s+/g, '_');
  if (rawTitle) {
    posterCandidates.push(`https://www.isaimini18.info/files/images/${rawTitle}.jpg`);
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      background: 'rgba(0,0,0,0.85)',
      backdropFilter: 'blur(16px)',
      WebkitBackdropFilter: 'blur(16px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '1.5rem',
    }} onClick={onClose}>
      <div style={{
        width: '100%', maxWidth: 750,
        background: 'linear-gradient(145deg, rgba(22,22,40,0.98) 0%, rgba(12,12,24,0.99) 100%)',
        border: '1px solid rgba(255,255,255,0.08)',
        borderRadius: 24,
        overflow: 'hidden',
        boxShadow: '0 30px 80px rgba(0,0,0,0.8), 0 0 0 1px rgba(124,106,247,0.15)',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
      }} onClick={e => e.stopPropagation()}>

        {/* Top Border Accent Line */}
        <div style={{
          height: 3,
          background: `linear-gradient(90deg, transparent, ${accentColor}, transparent)`,
        }} />

        {/* Modal Body */}
        <div style={{
          display: 'flex',
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: '2rem',
          padding: '2.5rem 2rem',
        }}>
          {/* Left Column: Poster */}
          <div style={{
            flex: '1 1 220px',
            maxWidth: 260,
            aspectRatio: '2/3',
            borderRadius: 16,
            overflow: 'hidden',
            boxShadow: '0 12px 32px rgba(0,0,0,0.5)',
            border: '1px solid rgba(255,255,255,0.08)',
            background: 'var(--surface3)',
            position: 'relative',
          }}>
            <PosterWithBackups candidates={posterCandidates} title={movie.cleanTitle || movie.title} hue={hue} hue2={hue2} />
          </div>

          {/* Right Column: Info */}
          <div style={{
            flex: '2 2 320px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            minWidth: 0,
          }}>
            <div>
              {/* Title */}
              <h1 style={{
                fontFamily: 'Outfit, sans-serif',
                fontSize: '1.6rem',
                fontWeight: 900,
                color: '#fff',
                lineHeight: 1.25,
                letterSpacing: '-0.02em',
                marginBottom: '0.65rem',
              }}>
                {details.name}
              </h1>

              {/* Source Badge */}
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
                <span className="source-badge" style={{ ...sourceBadgeStyle, fontSize: '0.65rem', padding: '0.22rem 0.65rem', border: '1px solid' }}>
                  🌐 {sourceLabel}
                </span>
                {loading && (
                  <span style={{ fontSize: '0.65rem', fontWeight: 700, padding: '0.22rem 0.65rem', color: 'var(--yellow)', animation: 'pulse2 1.5s infinite' }}>
                    ⟳ Loading extended info…
                  </span>
                )}
              </div>

              {/* Structured Metadata Fields */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.85rem' }}>
                <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.04)', paddingBottom: '0.45rem' }}>
                  <span style={{ width: '120px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', fontSize: '0.7rem', letterSpacing: '0.05em' }}>Name</span>
                  <span style={{ color: 'var(--text)', fontWeight: 600 }}>{details.name}</span>
                </div>
                
                <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.04)', paddingBottom: '0.45rem' }}>
                  <span style={{ width: '120px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', fontSize: '0.7rem', letterSpacing: '0.05em' }}>Release Date</span>
                  <span style={{ color: 'var(--text2)' }}>{details.releaseDate || 'Unknown'}</span>
                </div>

                <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.04)', paddingBottom: '0.45rem' }}>
                  <span style={{ width: '120px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', fontSize: '0.7rem', letterSpacing: '0.05em' }}>Language</span>
                  <span style={{ color: 'var(--accent2)', fontWeight: 600 }}>{details.language || 'Cinema'}</span>
                </div>

                <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.04)', paddingBottom: '0.45rem' }}>
                  <span style={{ width: '120px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', fontSize: '0.7rem', letterSpacing: '0.05em' }}>Genre</span>
                  <span style={{ color: '#6ee7b7' }}>{details.genre || 'Action, Drama'}</span>
                </div>

                <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.04)', paddingBottom: '0.45rem' }}>
                  <span style={{ width: '120px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', fontSize: '0.7rem', letterSpacing: '0.05em' }}>Actor/Actress</span>
                  <span style={{ color: 'var(--text2)', lineBreak: 'anywhere' }}>{details.cast || 'N/A'}</span>
                </div>

                <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.04)', paddingBottom: '0.45rem' }}>
                  <span style={{ width: '120px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', fontSize: '0.7rem', letterSpacing: '0.05em' }}>Duration</span>
                  <span style={{ color: '#fcd34d' }}>{details.duration || '2 Hours 15 Mins'}</span>
                </div>
              </div>

              {/* Overview / Storyline */}
              {details.overview && (
                <div style={{ marginTop: '1.25rem' }}>
                  <h3 style={{ fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)', marginBottom: '0.35rem' }}>Storyline</h3>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text2)', lineHeight: 1.5, maxHeight: '80px', overflowY: 'auto' }}>
                    {details.overview}
                  </p>
                </div>
              )}
            </div>

            {/* Action Buttons Row */}
            <div style={{
              display: 'flex',
              gap: '0.65rem',
              alignItems: 'center',
              flexWrap: 'wrap',
              marginTop: '1.5rem',
              paddingTop: '1.25rem',
              borderTop: '1px solid rgba(255,255,255,0.05)',
            }}>
              {isIsaiminiMovie ? (
                <button className="btn btn-success" style={{ padding: '0.65rem 1.6rem', borderRadius: 12, display: 'flex', alignItems: 'center', gap: '0.45rem' }}
                  onClick={() => setShowQuality(true)}>
                  🎬 Download Movie
                </button>
              ) : (
                <button className="btn btn-success" style={{ padding: '0.65rem 1.6rem', borderRadius: 12, display: 'flex', alignItems: 'center', gap: '0.45rem' }}
                  onClick={() => onFindDownloads(movie.title, movie.downloadUrl)}>
                  ⬇ Get Download Links
                </button>
              )}

              <button
                className={`btn btn-ghost trailer-btn${trailerLoading === movie.title ? ' loading' : ''}`}
                style={{ padding: '0.65rem 1.4rem', borderRadius: 12, display: 'flex', alignItems: 'center', gap: '0.45rem', border: '1px solid rgba(255,255,255,0.08)' }}
                disabled={trailerLoading === movie.title}
                onClick={() => onTrailer(movie.title)}>
                {trailerLoading === movie.title ? '⟳ Loading Trailer…' : '📺 Watch Trailer'}
              </button>

              <span style={{ flex: 1 }} />

              <button className="btn btn-ghost" style={{ padding: '0.65rem 1.20rem', borderRadius: 12, color: 'var(--muted)' }} onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        </div>
      </div>

      {showQuality && (
        <QualityPickerModal
          movie={movie}
          onClose={() => setShowQuality(false)}
          onDownload={(viewUrl) => {
            setShowQuality(false);
            onClose();
            onFindDownloads(movie.cleanTitle || movie.title, viewUrl);
          }}
          onDownloadSelected={(selectedItems) => {
            setShowQuality(false);
            onClose();
            if (selectedItems.length === 1) {
              onFindDownloads(movie.cleanTitle || movie.title, selectedItems[0].filePageUrl || selectedItems[0].viewPageUrl);
            } else if (selectedItems.length > 1) {
              // Queue all selected items for sequential download via startDownloadRequest
              startDownloadRequest({
                url: selectedItems[0].filePageUrl || selectedItems[0].viewPageUrl,
                items: selectedItems.map(f => ({ url: f.filePageUrl || f.viewPageUrl, name: f.filename })),
                downloadMode: 'video'
              });
              onFindDownloads(movie.cleanTitle || movie.title, null);
            }
          }}
        />
      )}
    </div>
  );
}


// ── TrailerModal ──────────────────────────────────────────────────────────────
function TrailerModal({ data, onClose }) {
  const [useServerStream, setUseServerStream] = useState(false);

  useEffect(() => {
    setUseServerStream(data?.embeddable === false);
  }, [data]);

  if (!data) return null;
  const watchUrl = data.url || (data.embedUrl ? `https://www.youtube.com/watch?v=${data.embedUrl.match(/embed\/([^?]+)/)?.[1]}` : '');
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 10000,
      background: 'rgba(0,0,0,0.88)',
      backdropFilter: 'blur(14px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '1rem',
    }} onClick={onClose}>
      <div style={{
        width: '100%', maxWidth: 860,
        background: 'linear-gradient(145deg,rgba(18,18,35,0.98),rgba(10,10,20,0.99))',
        border: '1px solid rgba(124,106,247,0.3)',
        borderRadius: 20,
        overflow: 'hidden',
        boxShadow: '0 30px 80px rgba(0,0,0,0.7), 0 0 0 1px rgba(124,106,247,0.1)',
        position: 'relative',
      }} onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'0.9rem 1.2rem', borderBottom:'1px solid rgba(255,255,255,0.07)' }}>
          <div>
            <div style={{ fontWeight:800, fontSize:'1rem', color:'var(--text)', fontFamily:'Outfit,sans-serif' }}>
              📺 {data.ytTitle || data.title}
            </div>
            {data.channel && (
              <div style={{ fontSize:'0.72rem', color:'var(--muted)', marginTop:'0.15rem' }}>{data.channel}</div>
            )}
          </div>
          <button onClick={onClose} style={{
            background:'rgba(255,255,255,0.08)', border:'none', color:'var(--text2)',
            width:32, height:32, borderRadius:'50%', cursor:'pointer', fontSize:'1rem',
            display:'flex', alignItems:'center', justifyContent:'center',
            transition:'background 0.15s',
          }}
          onMouseEnter={e => e.currentTarget.style.background='rgba(248,113,113,0.2)'}
          onMouseLeave={e => e.currentTarget.style.background='rgba(255,255,255,0.08)'}
          >✕</button>
        </div>

        {/* YouTube embed or Direct Server Stream fallback */}
        <div style={{ position:'relative', paddingBottom:'56.25%', height:0, background:'#000' }}>
          {useServerStream && watchUrl ? (
            <video
              controls
              autoPlay
              src={`${API}/api/stream-youtube?url=${encodeURIComponent(watchUrl)}`}
              style={{ position:'absolute', top:0, left:0, width:'100%', height:'100%', background:'#000' }}
            />
          ) : (
            <iframe
              src={data.embedUrl}
              title={data.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              style={{ position:'absolute', top:0, left:0, width:'100%', height:'100%', border:'none' }}
            />
          )}
        </div>

        {/* Footer */}
        <div style={{ padding:'0.65rem 1.2rem', display:'flex', gap:'0.75rem', alignItems:'center', borderTop:'1px solid rgba(255,255,255,0.06)', flexWrap:'wrap' }}>
          <a href={watchUrl}
            target="_blank" rel="noopener noreferrer"
            style={{ fontSize:'0.72rem', color:'var(--accent2)', fontWeight:700, textDecoration:'none' }}>
            ↗ Open on YouTube
          </a>
          <button
            onClick={() => setUseServerStream(s => !s)}
            style={{
              padding:'0.3rem 0.85rem', borderRadius:999, border:'1px solid rgba(124,106,247,0.45)',
              background: useServerStream ? 'rgba(124,106,247,0.25)' : 'rgba(255,255,255,0.06)',
              color:'var(--accent3)', cursor:'pointer', fontFamily:'inherit', fontSize:'0.72rem', fontWeight:700,
            }}>
            {useServerStream ? '📺 Try YouTube Embed' : '⚡ Video Unavailable? Stream via Server'}
          </button>
          <span style={{ flex:1 }} />
          <button onClick={onClose} style={{
            padding:'0.35rem 1rem', borderRadius:999, border:'1px solid rgba(255,255,255,0.12)',
            background:'rgba(255,255,255,0.06)', color:'var(--text2)', cursor:'pointer',
            fontFamily:'inherit', fontSize:'0.75rem', fontWeight:700,
          }}>Close</button>
        </div>
      </div>
    </div>
  );
}

// ── DownloadAwareFileRow ──────────────────────────────────────────────────────
function DownloadAwareFileRow({ file, onDelete, onStudio, onPlay, activeDownload, onStopDownload, onResumeDownload }) {
  const [expanded, setExpanded] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState(file.name);
  const isTrackedDownload = file.type === 'file' && matchesDownloadFile(file.path, activeDownload);
  const downloadStatus = isTrackedDownload ? activeDownload?.status : '';
  const sizeText = isTrackedDownload
    ? `${activeDownload?.downloadedLabel || fmtSize(file.size)}${activeDownload?.totalLabel ? ` / ${activeDownload.totalLabel}` : ''}`
    : fmtSize(file.size);

  const handleRename = async () => {
    await fetch(`${API}/api/rename`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oldPath: file.path, newName }) });
    setRenaming(false);
    onDelete();
  };

  return (
    <div>
      <div className={`file-row ${file.type === 'folder' ? 'folder-row' : ''}`}>
        <span className="file-icon">{file.type === 'folder' ? (expanded ? '📂' : '📁') : fmtExt(file.ext)}</span>
        <div className="file-main">
          {renaming
            ? <input className="rename-input" value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleRename()} autoFocus />
            : <span className="file-name" title={file.path}>{file.name}</span>
          }
          {isTrackedDownload && (
            <div className="file-submeta">
              <span className={`badge ${downloadStatusClass(downloadStatus)}`}>{downloadStatusLabel(downloadStatus || 'tracking')}</span>
              <span className="file-path-text" title={activeDownload?.filePath || file.path}>{activeDownload?.filePath || file.path}</span>
            </div>
          )}
        </div>
        <span className="file-meta">{sizeText}</span>
        <div className="file-actions">
          {file.type === 'folder' && (
            <button className="btn btn-ghost btn-sm" onClick={() => setExpanded(p => !p)}>{expanded ? '▲' : '▼'}</button>
          )}
          {file.type === 'file' && (
            <>
              <button className="btn btn-success btn-sm" onClick={() => onPlay(file.path)}>▶ Play</button>
              <a href={getBrowserDownloadUrl(file.path)} download={file.name} className="btn btn-ghost btn-sm" title="Save to your device">⬇ Save</a>
              <button className="btn btn-primary btn-sm" onClick={() => onStudio(file.path)}>✂️ Studio</button>
              {isTrackedDownload && activeDownload?.canStop && <button className="btn btn-ghost btn-sm" onClick={onStopDownload}>⏹</button>}
              {isTrackedDownload && activeDownload?.canResume && <button className="btn btn-primary btn-sm" onClick={onResumeDownload}>▶ Resume</button>}
            </>
          )}
          {renaming
            ? <><button className="btn btn-success btn-sm" onClick={handleRename}>✓</button><button className="btn btn-ghost btn-sm" onClick={() => setRenaming(false)}>✕</button></>
            : <button className="btn btn-ghost btn-sm" onClick={() => setRenaming(true)}>✏️</button>
          }
          <button className="btn btn-danger btn-sm" onClick={() => onDelete(file.path)}>🗑</button>
        </div>
      </div>
      {file.type === 'folder' && expanded && file.children?.length > 0 && (
        <div className="children-indent">
          {file.children.map((child, i) => (
            <DownloadAwareFileRow key={i} file={child} onDelete={onDelete} onStudio={onStudio} onPlay={onPlay} activeDownload={activeDownload} onStopDownload={onStopDownload} onResumeDownload={onResumeDownload} />
          ))}
        </div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════
//  WEBSITE SOURCES MANAGER COMPONENT
// ════════════════════════════════════════════════════════
function WebsiteSourcesManager({ API }) {
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autoDiscovering, setAutoDiscovering] = useState(false);
  const [testResults, setTestResults] = useState({});
  const [testingId, setTestingId] = useState(null);
  const [toast, setToast] = useState('');
  const [autoDiscoverData, setAutoDiscoverData] = useState(null);

  const fetchSources = async () => {
    setLoading(true);
    try {
      const r = await fetch(`${API}/api/website-sources`);
      const d = await r.json();
      if (d.success) setSources(d.sources || []);
    } catch (e) {
      console.error('Error fetching website sources:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSources();
  }, []);

  const handleUrlChange = (id, newUrl) => {
    setSources(prev => prev.map(s => s.id === id ? { ...s, baseUrl: newUrl } : s));
  };

  const handleTestUrl = async (id, url) => {
    setTestingId(id);
    try {
      const r = await fetch(`${API}/api/test-website-source`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      const d = await r.json();
      if (d.success) {
        setTestResults(prev => ({ ...prev, [id]: d.result }));
        setSources(prev => prev.map(s => s.id === id ? {
          ...s,
          status: d.result.ok ? 'online' : 'offline',
          latency: d.result.latency,
          statusCode: d.result.status,
          pageTitle: d.result.title
        } : s));
      }
    } catch (e) {
      setTestResults(prev => ({ ...prev, [id]: { ok: false, error: e.message } }));
    } finally {
      setTestingId(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const r = await fetch(`${API}/api/website-sources`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources })
      });
      const d = await r.json();
      if (d.success) {
        setToast('✅ Website links saved! Movie Discovery now uses updated domains.');
        setTimeout(() => setToast(''), 4000);
      }
    } catch (e) {
      setToast('❌ Error saving website links: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleAutoDiscover = async () => {
    setAutoDiscovering(true);
    try {
      const r = await fetch(`${API}/api/auto-discover-domains`, { method: 'POST' });
      const d = await r.json();
      if (d.success) {
        setAutoDiscoverData(d.discoveries);
        setToast('⚡ Domain auto-discovery complete! Check suggestions below.');
        setTimeout(() => setToast(''), 4000);
      }
    } catch (e) {
      setToast('❌ Discovery failed: ' + e.message);
    } finally {
      setAutoDiscovering(false);
    }
  };

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.5rem', borderBottom: '1px solid var(--border)', paddingBottom: '1.2rem' }}>
        <div>
          <div className="card-title" style={{ fontSize: '1.4rem', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <span>🌐</span> Website Domain &amp; Link Manager
            {!loading && sources.length > 0 && (() => {
              const onlineCnt = sources.filter(s => s.status === 'online').length;
              return (
                <span className={`badge ${onlineCnt === sources.length ? 'badge-green' : 'badge-yellow'}`}>
                  ● Source Health: {onlineCnt}/{sources.length} Online
                </span>
              );
            })()}
          </div>
          <div className="card-subtitle" style={{ maxWidth: 650 }}>
            Update target website URLs for <strong>Isaimini</strong>, <strong>IsaiDub</strong>, <strong>MoviesDada</strong> &amp; <strong>TamilYogi</strong>. When external domains change, update them here or click ⚡ <em>Auto-Detect Live Domains</em>.
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
          <button className="btn btn-ghost" onClick={fetchSources} disabled={loading}>
            🔄 Refresh Status
          </button>
          <button className="btn btn-primary" onClick={handleAutoDiscover} disabled={autoDiscovering}>
            {autoDiscovering ? '⚡ Scanning Search Engines…' : '⚡ Auto-Detect Live Domains'}
          </button>
        </div>
      </div>

      {toast && (
        <div style={{
          padding: '0.85rem 1.25rem', borderRadius: 12, marginBottom: '1.25rem', fontWeight: 700, fontSize: '0.88rem',
          background: toast.startsWith('✅') ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)',
          border: `1px solid ${toast.startsWith('✅') ? '#10b981' : '#ef4444'}`,
          color: toast.startsWith('✅') ? '#6ee7b7' : '#f87171',
        }}>
          {toast}
        </div>
      )}

      {loading ? (
        <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--muted)' }}>
          <div style={{ fontSize: '2rem', animation: 'spin 1s linear infinite', display: 'inline-block', marginBottom: '0.75rem' }}>⟳</div>
          <div>Testing website links and fetching configuration…</div>
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '1.25rem', marginBottom: '1.5rem' }}>
            {sources.map(src => {
              const pingResult = testResults[src.id];
              const isLive = src.status === 'online' || pingResult?.ok;
              const suggestions = autoDiscoverData?.[src.id] || [];

              return (
                <div key={src.id} style={{
                  background: 'var(--surface2)',
                  border: '1px solid var(--border)',
                  borderRadius: 16,
                  padding: '1.35rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.9rem',
                  position: 'relative',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.2)'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{
                        display: 'inline-block', width: 10, height: 10, borderRadius: '50%',
                        background: src.badgeColor || 'var(--accent)',
                        boxShadow: `0 0 10px ${src.badgeColor}`
                      }} />
                      <span style={{ fontWeight: 800, fontSize: '1.1rem', color: '#fff' }}>{src.name}</span>
                    </div>

                    <span style={{
                      fontSize: '0.72rem', fontWeight: 800, padding: '0.25rem 0.65rem', borderRadius: 999,
                      background: isLive ? 'rgba(16,185,129,0.18)' : 'rgba(239,68,68,0.18)',
                      border: `1px solid ${isLive ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'}`,
                      color: isLive ? '#6ee7b7' : '#f87171',
                      display: 'flex', alignItems: 'center', gap: '0.3rem'
                    }}>
                      {isLive ? '🟢 ONLINE' : '🔴 OFFLINE'} {src.latency && `(${src.latency})`}
                    </span>
                  </div>

                  <div style={{ fontSize: '0.8rem', color: 'var(--muted)', lineHeight: 1.4 }}>
                    {src.description}
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.35rem' }}>
                      Base Domain URL
                    </label>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        type="text"
                        value={src.baseUrl}
                        onChange={e => handleUrlChange(src.id, e.target.value)}
                        placeholder="https://domain.com"
                        style={{
                          flex: 1,
                          padding: '0.55rem 0.85rem',
                          borderRadius: 10,
                          border: '1px solid var(--border)',
                          background: 'rgba(0,0,0,0.3)',
                          color: '#fff',
                          fontFamily: 'monospace',
                          fontSize: '0.85rem',
                          fontWeight: 600
                        }}
                      />
                      <button
                        className="btn btn-ghost btn-sm"
                        disabled={testingId === src.id}
                        onClick={() => handleTestUrl(src.id, src.baseUrl)}
                        style={{ whiteSpace: 'nowrap', padding: '0.55rem 0.85rem', borderRadius: 10 }}>
                        {testingId === src.id ? '⟳ Testing…' : '🧪 Test Link'}
                      </button>
                    </div>
                  </div>

                  {(src.pageTitle || src.error || pingResult) && (
                    <div style={{
                      fontSize: '0.75rem', padding: '0.55rem 0.75rem', borderRadius: 8,
                      background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.05)',
                      color: 'var(--text2)', wordBreak: 'break-all'
                    }}>
                      {pingResult ? (
                        pingResult.ok ? (
                          <span style={{ color: '#6ee7b7' }}>✓ Connected: "{pingResult.title}"</span>
                        ) : (
                          <span style={{ color: '#f87171' }}>⚠ Ping Failed: {pingResult.error || 'HTTP ' + pingResult.status}</span>
                        )
                      ) : src.pageTitle ? (
                        <span>Title: "{src.pageTitle}"</span>
                      ) : (
                        <span style={{ color: '#f87171' }}>{src.error}</span>
                      )}
                    </div>
                  )}

                  {suggestions.length > 0 && (
                    <div style={{ marginTop: '0.2rem', padding: '0.65rem', background: 'rgba(124,106,247,0.1)', borderRadius: 10, border: '1px solid rgba(124,106,247,0.3)' }}>
                      <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--accent2)', marginBottom: '0.35rem' }}>
                        ⚡ Suggested Working Mirrors:
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        {suggestions.map((sugUrl, idx) => (
                          <button
                            key={idx}
                            style={{
                              fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.6rem',
                              borderRadius: 999, border: '1px solid var(--accent)',
                              background: 'rgba(124,106,247,0.2)', color: '#fff',
                              cursor: 'pointer', fontFamily: 'inherit'
                            }}
                            onClick={() => handleUrlChange(src.id, sugUrl)}>
                            Use {sugUrl}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem',
            padding: '1.1rem 1.5rem', background: 'var(--surface3)', borderRadius: 16,
            border: '1px solid var(--border)', boxShadow: '0 12px 32px rgba(0,0,0,0.4)'
          }}>
            <div style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
              💡 Changes saved here apply immediately across Movie Discovery scrapers and search resolvers.
            </div>
            <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  setToast('🔄 Auto-healing & updating all source links...');
                  try {
                    const r = await fetch(`${API}/api/auto-heal-sources`, { method: 'POST' });
                    const d = await r.json();
                    if (d?.sources) setSources(d.sources);
                    setToast(d?.updated ? '✅ Auto-healed broken links with live mirrors!' : '✅ All source links are already healthy!');
                  } catch (e) {
                    setToast('❌ Auto-heal error: ' + e.message);
                  }
                  setTimeout(() => setToast(''), 4000);
                }}
                style={{ padding: '0.75rem 1.25rem', borderRadius: 12, fontSize: '0.9rem', fontWeight: 700 }}>
                🔄 Auto-Heal All Links
              </button>
              <button
                className="btn btn-success"
                onClick={handleSave}
                disabled={saving}
                style={{ padding: '0.75rem 2rem', borderRadius: 12, fontSize: '0.95rem', fontWeight: 800 }}>
                {saving ? '⟳ Saving Links…' : '💾 Save Website Links'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════
//  MAIN APP
// ════════════════════════════════════════════════════════
const CAT_GROUPS = [
  {
    label: '🎭 Kollywood (Tamil)',
    color: '#7c6af7',
    items: [
      { id: 'kollywood',  label: 'Tamil Movies',         flag: '🎭', hasYears: true,  src: 'Isaimini' },
      { id: 'tamildada',  label: 'Tamil (MoviesDada)',   flag: '🎭', hasYears: true,  src: 'MoviesDada' },
      { id: 'dubbed',     label: 'Tamil Dubbed',         flag: '🗣', hasYears: true,  src: 'Isaimini' },
      { id: 'unofficialtamil', label: 'Unofficial Dubbed', flag: '📼', hasYears: false, src: 'Isaimini' },
    ],
  },
  {
    label: '🌸 Tollywood (Telugu)',
    color: '#06b6d4',
    items: [
      { id: 'tollywood',  label: 'Telugu Movies',        flag: '🌸', hasYears: true,  src: 'Isaimini' },
      { id: 'telugudada', label: 'Telugu (MoviesDada)',  flag: '🌸', hasYears: true,  src: 'MoviesDada' },
      { id: 'telugudubbed', label: 'Telugu Dubbed',      flag: '🗣', hasYears: false, src: 'Isaimini' },
      { id: 'unofficialtelugu', label: 'Unofficial Dubbed', flag: '📼', hasYears: false, src: 'Isaimini' },
    ],
  },
  {
    label: '🇺🇸 IsaiDub (Hollywood Tamil)',
    color: '#f59e0b',
    items: [
      { id: 'hollywood',          label: 'Yearly Releases',     flag: '🇺🇸', hasYears: true,  src: 'IsaiDub' },
      { id: 'isaidub_hd',         label: 'HD Daily Updates',    flag: '🔥', hasYears: false, src: 'IsaiDub' },
      { id: 'isaidub_collections',label: 'Collections',         flag: '🗂', hasYears: false, src: 'IsaiDub' },
      { id: 'isaidub_atoz',       label: 'A-Z All Movies',      flag: '🔤', hasYears: false, src: 'IsaiDub' },
      { id: 'isaidub_chinese',    label: 'Chinese Dubbed',      flag: '🇨🇳', hasYears: false, src: 'IsaiDub' },
      { id: 'isaidub_webseries',  label: 'Web Series',          flag: '📺', hasYears: false, src: 'IsaiDub' },
      { id: 'isaidub_english',    label: 'Hollywood (English)', flag: '🎬', hasYears: false, src: 'IsaiDub' },
    ],
  },
  {
    label: '🌴 Malayalam',
    color: '#10b981',
    items: [
      { id: 'malayalam',    label: 'Malayalam Movies',   flag: '🌴', hasYears: true,  src: 'MoviesDada' },
      { id: 'malayalamseries', label: 'Malayalam Series', flag: '📺', hasYears: false, src: 'Isaimini' },
    ],
  },
  {
    label: '🎬 Multi-Language',
    color: '#ec4899',
    items: [
      { id: 'bollywood',    label: 'Bollywood',          flag: '🎬', hasYears: true,  src: 'MoviesDada' },
      { id: 'hollywoodeng', label: 'Hollywood English',  flag: '🌍', hasYears: true,  src: 'MoviesDada' },
      { id: 'tamildubd',    label: 'Tamil Dubbed (DaDa)',flag: '🗣', hasYears: false, src: 'MoviesDada' },
      { id: 'kannada',      label: 'Kannada',            flag: '🌻', hasYears: false, src: 'Isaimini' },
    ],
  },
  {
    label: '📺 Web Series',
    color: '#8b5cf6',
    items: [
      { id: 'tamilseries',     label: 'Tamil Series',     flag: '📺', hasYears: false, src: 'Isaimini' },
      { id: 'teluguseries',    label: 'Telugu Series',    flag: '📺', hasYears: false, src: 'Isaimini' },
      { id: 'kannadaseries',   label: 'Kannada Series',   flag: '📺', hasYears: false, src: 'Isaimini' },
      { id: 'hindiseries',     label: 'Hindi Series',     flag: '📺', hasYears: false, src: 'MoviesDada' },
      { id: 'englishseries',   label: 'English Series',   flag: '📺', hasYears: false, src: 'IsaiDub' },
    ],
  },
  {
    label: '🐉 Anime',
    color: '#f59e0b',
    items: [
      { id: 'anime_tamil',     label: 'Tamil Dubbed Anime', flag: '🐉', hasYears: false, src: 'IsaiDub' },
      { id: 'anime_global',    label: 'Global Anime (Sub/Dub)', flag: '⛩️', hasYears: false, src: 'Worldwide' },
    ],
  },
];
const ALL_INDUSTRIES_FLAT = CAT_GROUPS.flatMap(g => g.items);
const INDUSTRIES = ALL_INDUSTRIES_FLAT; // backward compat

export default function App() {
  const [tab, setTab] = useState('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const [files, setFiles] = useState([]);
  const [logs, setLogs] = useState([]);
  const [studioFile, setStudioFile] = useState('');
  const [metadata, setMetadata] = useState(null);
  const [downloadUrl, setDownloadUrl] = useState('');
  const [downloadState, setDownloadState] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadMode, setDownloadMode] = useState('video');
  const [inspecting, setInspecting] = useState(false);
  const [downloadOptions, setDownloadOptions] = useState(null);
  const [selectedQuality, setSelectedQuality] = useState('');
  const [selectedItemIds, setSelectedItemIds] = useState([]);
  const logsRef = useRef(null);
  const autoSavedDownloadIdRef = useRef(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [activePlayFile, setActivePlayFile] = useState('');
  const [history, setHistory] = useState([]);
  const [urlQueue, setUrlQueue] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cinevault_url_queue') || '[]'); } catch { return []; }
  });
  const [autoRunQueue, setAutoRunQueue] = useState(true);
  const [showBatchBox, setShowBatchBox] = useState(false);
  const [batchUrlsText, setBatchUrlsText] = useState('');
  const [libraryType, setLibraryType] = useState('all'); // all | video | audio
  const [librarySort, setLibrarySort] = useState('default'); // default | largest | az
  const [watchProgressMap, setWatchProgressMap] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cinevault_watch_progress') || '{}'); } catch { return {}; }
  });
  const [themePrefs, setThemePrefs] = useState(() => loadThemePrefs());
  const [toasts, setToasts] = useState([]);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [spotlightIdx, setSpotlightIdx] = useState(0);
  const [watchedMap, setWatchedMap] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cinevault_watched_movies') || '{}'); } catch { return {}; }
  });
  const [cmdOpen, setCmdOpen] = useState(false);
  const [userMetaMap, setUserMetaMap] = useState({});
  const [sourceHealth, setSourceHealth] = useState(null);
  const [remoteStatus, setRemoteStatus] = useState(null);

  const fetchRemoteStatus = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/remote/status`);
      const d = await r.json();
      if (d?.success) setRemoteStatus(d);
    } catch {}
  }, []);
  const [libraryView, setLibraryView] = useState('list'); // list | grid
  const [dlConcurrency, setDlConcurrency] = useState(1);
  const [dlSpeedLimit, setDlSpeedLimit] = useState('');
  const [dlScheduleTime, setDlScheduleTime] = useState('');
  const [scheduledDownloads, setScheduledDownloads] = useState([]);
  const [dragQueueIdx, setDragQueueIdx] = useState(null);
  const [advFiltersByTab, setAdvFiltersByTab] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cinevault_tab_filters') || '{}'); } catch { return {}; }
  });

  const getTabAdvFilters = useCallback((tId) => ({
    ...DEFAULT_ADV_FILTERS,
    ...(advFiltersByTab[tId] || {}),
    personal: { ...DEFAULT_ADV_FILTERS.personal, ...(advFiltersByTab[tId]?.personal || {}) },
  }), [advFiltersByTab]);

  const setTabAdvFilters = useCallback((tId, next) => {
    setAdvFiltersByTab(prev => {
      const updated = { ...prev, [tId]: next };
      try { localStorage.setItem('cinevault_tab_filters', JSON.stringify(updated)); } catch {}
      return updated;
    });
  }, []);

  const fetchScheduledDownloads = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/download-schedule`);
      const d = await r.json();
      if (d?.success) setScheduledDownloads(d.items || []);
    } catch {}
  }, []);

  const syncDownloadSettings = useCallback(async (patch) => {
    try {
      await fetch(`${API}/api/download-settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    } catch {}
  }, []);

  const handleScheduleUrl = async () => {
    const targetUrl = downloadUrl.trim() || urlQueue[0]?.url || '';
    if (!targetUrl) { showToast('Enter a URL first to schedule it', 'error'); return; }
    if (!dlScheduleTime) { showToast('Pick a schedule time first', 'error'); return; }
    const [hh, mm] = dlScheduleTime.split(':').map(n => parseInt(n, 10));
    const runDate = new Date();
    runDate.setHours(hh || 0, mm || 0, 0, 0);
    if (runDate.getTime() <= Date.now()) runDate.setDate(runDate.getDate() + 1);
    try {
      const r = await fetch(`${API}/api/download-schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl, title: targetUrl, downloadMode, runAt: runDate.toISOString() }),
      });
      const d = await r.json();
      if (d?.success) {
        setScheduledDownloads(d.items || []);
        setDownloadUrl('');
        showToast(`⏰ Scheduled for ${runDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, 'success');
      }
    } catch (e) {
      showToast('Failed to schedule: ' + e.message, 'error');
    }
  };

  const handleRetryDownload = async () => {
    try {
      const r = await fetch(`${API}/api/download-retry`, { method: 'POST' });
      const d = await r.json();
      if (r.ok) {
        setDownloadState(d.download || null);
        setDownloading(isBusyStatus(d.download?.status));
        showToast('🔁 Retrying failed download…', 'info');
      } else {
        showToast(d.error || 'Cannot retry', 'error');
      }
    } catch (e) {
      showToast(e.message, 'error');
    }
  };

  useEffect(() => {
    fetch(`${API}/api/movie-meta`).then(r => r.json()).then(d => { if (d?.meta) setUserMetaMap(d.meta); }).catch(() => {});
    fetch(`${API}/api/source-health`).then(r => r.json()).then(d => { if (d?.success) setSourceHealth(d); }).catch(() => {});
    fetch(`${API}/api/download-settings`).then(r => r.json()).then(d => {
      if (d?.settings) {
        if (d.settings.maxConcurrent) setDlConcurrency(d.settings.maxConcurrent);
        if (typeof d.settings.speedLimit === 'string') setDlSpeedLimit(d.settings.speedLimit);
      }
    }).catch(() => {});
    fetchScheduledDownloads();
    fetchRemoteStatus();
  }, [fetchScheduledDownloads, fetchRemoteStatus]);

  useEffect(() => {
    applyThemePrefs(themePrefs);
  }, [themePrefs]);

  const showToast = useCallback((message, type = 'info', undoAction = null) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts(prev => [...prev.slice(-4), { id, message, type, undoAction }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, undoAction ? 5500 : 3400);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const handleEnableRemoteQuick = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/remote/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      const d = await r.json();
      if (d?.success) {
        fetchRemoteStatus();
        showToast(`📡 LAN Access ON · PIN: ${d.pin}`, 'success');
      }
    } catch {}
  }, [fetchRemoteStatus, showToast]);

  const getMovieKey = useCallback((movie) => {
    return movie?.id || movie?.downloadUrl || movie?.pageUrl || movie?.wikiUrl || `${movie?.cleanTitle || movie?.title || 'item'}-${movie?.year || ''}`;
  }, []);

  const toggleWatchedMovie = useCallback((movie) => {
    const key = getMovieKey(movie);
    const title = movie?.cleanTitle || movie?.title || 'Movie';
    setWatchedMap(prev => {
      const wasWatched = Boolean(prev[key]);
      const next = { ...prev };
      if (wasWatched) delete next[key];
      else next[key] = { title, watchedAt: Date.now() };
      try { localStorage.setItem('cinevault_watched_movies', JSON.stringify(next)); } catch {}
      showToast(
        wasWatched ? `Marked "${title}" as unwatched` : `Marked "${title}" as watched`,
        'success',
        () => {
          setWatchedMap(cur => {
            const reverted = { ...cur };
            if (wasWatched) reverted[key] = { title, watchedAt: Date.now() };
            else delete reverted[key];
            try { localStorage.setItem('cinevault_watched_movies', JSON.stringify(reverted)); } catch {}
            return reverted;
          });
        }
      );
      return next;
    });
  }, [getMovieKey, showToast]);

  useEffect(() => {
    const timer = setInterval(() => {
      setSpotlightIdx(i => (i + 1) % 5);
    }, 7000);
    return () => clearInterval(timer);
  }, []);

  // Discovery
  const [releases, setReleases] = useState([]);
  const [releasesYears, setReleasesYears] = useState([String(CURRENT_YEAR)]);
  const [releasesLanguage, setReleasesLanguage] = useState('kollywood'); // Default to Kollywood (Tamil Cinema)
  const releasesAbortRef = useRef(null);

  // 2027+ Smart Hub: Watchlist, Personalized Recommendations, Worldwide/Anime & Offline
  const [watchlist, setWatchlist] = useState([]);
  const [recommendations, setRecommendations] = useState([]);
  const [prefLangLabel, setPrefLangLabel] = useState('kollywood');
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [offlineSaved, setOfflineSaved] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cinevault_offline_files') || '[]'); } catch { return []; }
  });
  const [worldwideQuery, setWorldwideQuery] = useState('');
  const [worldwideType, setWorldwideType] = useState('all'); // all | movie | series | anime
  const [worldwideLang, setWorldwideLang] = useState('all'); // all | ta | en | hi | te | ml | kn | ja | ko | zh
  const [worldwideYear, setWorldwideYear] = useState('all');
  const [worldwideResults, setWorldwideResults] = useState([]);
  const [worldwideLoading, setWorldwideLoading] = useState(false);
  const [worldwidePage, setWorldwidePage] = useState(1);
  const [worldwideTotal, setWorldwideTotal] = useState(0);
  const [worldwideHasMore, setWorldwideHasMore] = useState(false);

  const fetchWatchlist = useCallback(() => {
    fetch(`${API}/api/watchlist`).then(r => r.json()).then(d => {
      if (d?.items) setWatchlist(d.items);
    }).catch(() => {});
  }, []);

  const fetchRecommendations = useCallback((yr = null) => {
    const targetYr = yr || releasesYears.find(y => /^\d{4}$/.test(y)) || String(CURRENT_YEAR);
    fetch(`${API}/api/recommendations?year=${encodeURIComponent(targetYr)}`).then(r => r.json()).then(d => {
      if (d?.recommendations) setRecommendations(d.recommendations);
      if (d?.preferredLanguage) setPrefLangLabel(d.preferredLanguage);
    }).catch(() => {});
  }, [releasesYears]);

  const trackActivity = useCallback((movie, action = 'view') => {
    fetch(`${API}/api/track-activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: movie?.cleanTitle || movie?.title || 'Movie',
        language: releasesLanguage,
        industry: movie?.industry || releasesLanguage,
        year: movie?.year || '',
        studio: movie?.studio || '',
        action,
      }),
    }).catch(() => {});
  }, [releasesLanguage]);

  const toggleWatchlist = useCallback(async (movie) => {
    const title = movie?.cleanTitle || movie?.title || '';
    if (!title) return;
    const key = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${movie?.year || 'all'}`;
    const exists = watchlist.some(w => w.movie_key === key);
    try {
      if (exists) {
        const res = await fetch(`${API}/api/watchlist/${encodeURIComponent(key)}`, { method: 'DELETE' });
        const data = await res.json();
        if (data?.items) setWatchlist(data.items);
      } else {
        const res = await fetch(`${API}/api/watchlist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            movieKey: key,
            title,
            year: movie?.year || '',
            language: movie?.language || releasesLanguage,
            industry: movie?.industry || '',
            poster: movie?.posterUrl || movie?.poster || '',
            source: movie?.source || '',
            pageUrl: movie?.downloadUrl || movie?.pageUrl || '',
            wikiUrl: movie?.wikiUrl || '',
          }),
        });
        const data = await res.json();
        if (data?.items) setWatchlist(data.items);
        trackActivity(movie, 'watchlist');
      }
    } catch {}
  }, [watchlist, releasesLanguage, trackActivity]);

  const saveForOffline = useCallback(async (filePath) => {
    if (!filePath || !('caches' in window)) return;
    const rel = pathNormalize(filePath);
    const streamUrl = `${API}/stream/${rel.replace(/\\/g, '/')}`;
    try {
      const cache = await caches.open('cinevault-offline-v1');
      await cache.add(streamUrl);
      const next = Array.from(new Set([...offlineSaved, filePath]));
      setOfflineSaved(next);
      localStorage.setItem('cinevault_offline_files', JSON.stringify(next));
      alert(`✅ Saved for offline viewing: ${rel.split(/[\\/]/).pop()}`);
    } catch (e) {
      alert(`❌ Could not cache offline: ${e.message}`);
    }
  }, [offlineSaved]);

  const runWorldwideSearch = useCallback(async (e, nextPage = 1, append = false) => {
    if (e && e.preventDefault) e.preventDefault();
    setWorldwideLoading(true);
    try {
      const res = await fetch(
        `${API}/api/worldwide-search?q=${encodeURIComponent(worldwideQuery.trim())}&type=${worldwideType}&language=${worldwideLang}&year=${worldwideYear}&page=${nextPage}`
      );
      const data = await res.json();
      const incoming = data?.results || [];
      setWorldwideResults(prev => {
        if (!append) return incoming;
        const seen = new Set(prev.map(x => x.id));
        return [...prev, ...incoming.filter(x => !seen.has(x.id))];
      });
      setWorldwidePage(nextPage);
      setWorldwideTotal(data?.totalAvailable || incoming.length);
      setWorldwideHasMore(Boolean(data?.hasMore));
    } catch {
      if (!append) setWorldwideResults([]);
    }
    setWorldwideLoading(false);
  }, [worldwideQuery, worldwideType, worldwideLang, worldwideYear]);

  useEffect(() => {
    if (tab === 'worldwide') {
      runWorldwideSearch(null, 1, false);
    }
  }, [tab, worldwideType, worldwideLang, worldwideYear]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    fetchWatchlist();
    fetchRecommendations();
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [fetchWatchlist, fetchRecommendations]);

  const [releasesLoading, setReleasesLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [trailerModal, setTrailerModal] = useState(null); // { title, embedUrl, ytTitle, channel }
  const [trailerLoading, setTrailerLoading] = useState(null); // movie title being searched
  const [activeDetailMovie, setActiveDetailMovie] = useState(null); // movie details modal

  // Filters
  const [filterText, setFilterText] = useState('');
  const [filterMonth, setFilterMonth] = useState('');
  const [filterStudio, setFilterStudio] = useState('');
  const [filterCollection, setFilterCollection] = useState('');
  const [filterLetter, setFilterLetter] = useState('');
  const [filterSort, setFilterSort] = useState('newest'); // newest | oldest | az | za
  const [filterSource, setFilterSource] = useState(''); // '' | 'Isaimini' | 'IsaiDub' | 'MoviesDada'
  const [filterQuality, setFilterQuality] = useState(''); // '' | 'HD' | 'WebRip' | 'CAM' | '4K'
  const [showFilters, setShowFilters] = useState(true);
  const [showTrending, setShowTrending] = useState(true);
  const [moviePageSize, setMoviePageSize] = useState(48); // load 48 at a time
  const [catGroupFilter, setCatGroupFilter] = useState('all');
  const [catSourceFilter, setCatSourceFilter] = useState('all');
  const [catSearch, setCatSearch] = useState('');
  const [discoveryView, setDiscoveryView] = useState('grid'); // grid | compact | list
  const [filterWatchlistOnly, setFilterWatchlistOnly] = useState(false);
  const [filterDubbedOnly, setFilterDubbedOnly] = useState(false);
  const [showSpotlight, setShowSpotlight] = useState(true);

  // Deferred filter text — typing doesn't block card renders
  const deferredFilterText = useDeferredValue(filterText);

  // Library search
  const [librarySearch, setLibrarySearch] = useState('');

  // Studio sub-states
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(30);
  const [speed, setSpeed] = useState('1.5');
  const [audioBitrate, setAudioBitrate] = useState('320k');
  const [targetFormat, setTargetFormat] = useState('mp4');
  const [thumbSec, setThumbSec] = useState(1);

  // ── Fetchers ────────────────────────────────────────────────────────────────
  const fetchFiles = async () => {
    try {
      const r = await fetch(`${API}/api/files`);
      const d = await r.json();
      setFiles(d.files || []);
    } catch {}
  };
  const fetchHistory = async () => {
    try {
      const r = await fetch(`${API}/api/history`);
      const d = await r.json();
      setHistory(d.history || []);
    } catch {}
  };
  const fetchDownloadStatus = async () => {
    try {
      const r = await fetch(`${API}/api/download-status`);
      const d = await r.json();
      const next = d.download || null;
      setDownloadState(next);
      setDownloading(isBusyStatus(next?.status));
      setDownloadProgress(next?.percent || 0);
    } catch {}
  };
  const fetchUpcomingReleases = async (years, lang) => {
    if (releasesAbortRef.current) {
      releasesAbortRef.current.abort();
    }
    const controller = new AbortController();
    releasesAbortRef.current = controller;
    setReleases([]);
    setMoviePageSize(48);
    setReleasesLoading(true);
    try {
      const r = await fetch(`${API}/api/upcoming-releases?years=${encodeURIComponent(years)}&lang=${lang}`, { signal: controller.signal });
      const d = await r.json();
      if (!controller.signal.aborted) {
        setReleases(d.movies || []);
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
    } finally {
      if (!controller.signal.aborted) {
        setReleasesLoading(false);
      }
    }
  };
  const handleMovieSearch = async (query) => {
    if (!query.trim()) return;
    setSearchLoading(true);
    setSearchResults([]); // Clear previous results immediately for loading UX
    setSearchQuery(query);
    setTab('discovery');
    try {
      const r = await fetch(`${API}/api/search-movies`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
      const d = await r.json();
      setSearchResults(d.results || []);
    } catch {}
    finally { setSearchLoading(false); }
  };

  // ── Lifecycle ───────────────────────────────────────────────────────────────
  useEffect(() => { fetchFiles(); fetchHistory(); fetchDownloadStatus(); }, []);

  useEffect(() => {
    const es = new EventSource(`${API}/api/progress`);
    es.onmessage = (e) => {
      const d = JSON.parse(e.data);
      if (d.type === 'download_state') {
        const next = d.download || null;
        setDownloadState(next); setDownloading(isBusyStatus(next?.status)); setDownloadProgress(next?.percent || 0);
        if (['completed', 'paused', 'error'].includes(next?.status)) { fetchFiles(); fetchHistory(); }
        const dlPath = next?.filePath || next?.outputPath;
        if (next?.status === 'completed' && next?.id && dlPath && !next?.isDirectStream && autoSavedDownloadIdRef.current !== next.id) {
          autoSavedDownloadIdRef.current = next.id;
          triggerBrowserDownload(getBrowserDownloadUrl(dlPath, true), next.fileName || '');
        }
        return;
      }
      if (d.type !== 'connected') {
        if (d.type === 'download_progress_pct') setDownloadProgress(d.percent);
        else if (d.type?.includes('done')) setDownloadProgress(0);
        if (d.message) setLogs(prev => [...prev.slice(-300), { text: d.message, type: d.type, time: new Date().toLocaleTimeString() }]);
      }
      if (d.type === 'download_done') {
        setDownloading(false); fetchFiles(); fetchHistory(); fetchDownloadStatus(); fetchScheduledDownloads();
        showToast(d.message || 'Download complete!', 'success');
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try { new Notification('CineVault Download Complete', { body: d.message || 'Your media file is ready in Media Library.' }); } catch {}
        }
      }
      if (d.type === 'schedule_update') { fetchScheduledDownloads(); }
      if (d.type === 'download_paused' || d.type === 'download_error') { setDownloading(false); fetchFiles(); fetchDownloadStatus(); fetchScheduledDownloads(); }
    };
    return () => es.close();
  }, []);

  useEffect(() => {
    try { localStorage.setItem('cinevault_url_queue', JSON.stringify(urlQueue)); } catch {}
  }, [urlQueue]);

  useEffect(() => {
    if (!activePlayFile) {
      try { setWatchProgressMap(JSON.parse(localStorage.getItem('cinevault_watch_progress') || '{}')); } catch {}
    }
  }, [activePlayFile, tab]);

  useEffect(() => {
    const onGlobalKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(v => !v);
        return;
      }
      if (!isTyping && e.key === '?') {
        e.preventDefault();
        setShowShortcuts(v => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (cmdOpen) { setCmdOpen(false); return; }
        if (showShortcuts) { setShowShortcuts(false); return; }
      }
      if (e.altKey && !isTyping && /^[1-9]$/.test(e.key)) {
        const idx = parseInt(e.key, 10) - 1;
        const tabIds = ['dashboard', 'discovery', 'worldwide', 'watchlist', 'calendar', 'sources', 'downloader', 'library', 'studio'];
        if (tabIds[idx]) { e.preventDefault(); setTab(tabIds[idx]); }
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [tab, showShortcuts, cmdOpen]);

  const enqueueDownloadUrl = useCallback((url, title = '', mode = 'video') => {
    const clean = String(url || '').trim();
    if (!clean) return;
    setUrlQueue(prev => {
      if (prev.some(q => q.url === clean)) return prev;
      return [...prev, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, url: clean, title: title || clean, mode }];
    });
  }, []);

  const addBatchUrlsToQueue = () => {
    const lines = batchUrlsText.split(/\r?\n/).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s) || s.startsWith('magnet:'));
    if (lines.length === 0) return;
    setUrlQueue(prev => {
      const existing = new Set(prev.map(x => x.url));
      const added = lines.filter(u => !existing.has(u)).map((u, idx) => ({
        id: `${Date.now()}-${idx}`, url: u, title: u, mode: downloadMode,
      }));
      return [...prev, ...added];
    });
    setBatchUrlsText('');
    setShowBatchBox(false);
  };

  useEffect(() => {
    if (!autoRunQueue || downloading || inspecting || downloadOptions || urlQueue.length === 0) return;
    const [nextItem, ...rest] = urlQueue;
    setUrlQueue(rest);
    handleGetDownloadOptions(nextItem.url);
  }, [autoRunQueue, downloading, inspecting, downloadOptions, urlQueue.length]);

  useEffect(() => { if (logsRef.current) logsRef.current.scrollTop = logsRef.current.scrollHeight; }, [logs]);

  useEffect(() => {
    if (tab === 'library') fetchFiles();
    if (tab === 'dashboard') fetchHistory();
    if (tab === 'discovery') {
      const curCat = ALL_INDUSTRIES_FLAT.find(i => i.id === releasesLanguage);
      const effectiveYears = curCat?.hasYears === false ? 'All' : releasesYears.join(',');
      fetchUpcomingReleases(effectiveYears, releasesLanguage);
      setFilterText(''); setFilterMonth(''); setFilterStudio(''); setFilterCollection(''); setFilterLetter(''); setFilterSource(''); setFilterQuality(''); setFilterSort('newest');
    }
  }, [tab, releasesYears, releasesLanguage]);

  useEffect(() => {
    if (!isTrackableDownload(downloadState?.status)) return;
    const t = window.setInterval(() => { fetchFiles(); fetchDownloadStatus(); }, 3000);
    return () => window.clearInterval(t);
  }, [downloadState?.status]);

  // ── Handlers ────────────────────────────────────────────────────────────────
  const handleDelete = async (filePath) => {
    if (!filePath) { fetchFiles(); return; }
    if (!window.confirm('Delete permanently?')) return;
    await fetch(`${API}/api/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filePath }) });
    fetchFiles();
  };
  const openInStudio = (p) => { setStudioFile(p); setTab('studio'); setMetadata(null); };
  const resetSelectionPicker = () => { setDownloadOptions(null); setSelectedQuality(''); setSelectedItemIds([]); };

  const startDownloadRequest = async ({ url, items = [], downloadMode: dm = 'video' }) => {
    const isMagnet = /^magnet:/i.test(String(url || '').trim());
    const hasMagnetItem = items.some(it => /^magnet:/i.test(String(it.fileUrl || it.url || '').trim()));
    if (!isMagnet && !hasMagnetItem && items.length > 0) {
      setDownloading(true); setDownloadProgress(0);
      items.forEach((it, idx) => {
        const target = it.fileUrl || it.url;
        if (!target) return;
        setTimeout(() => {
          triggerBrowserDownload(getDirectBrowserDownloadUrl(target, dm, it.name || ''), it.name || '');
        }, idx * 400);
      });
      setLogs(prev => [...prev, { text: `⬇ Streaming ${items.length} file(s) directly to your browser Downloads folder (not saved on server).`, type: 'download_done', time: new Date().toLocaleTimeString() }]);
      return;
    }
    if (!isMagnet && /^https?:\/\//i.test(String(url || '').trim())) {
      setDownloading(true); setDownloadProgress(0);
      triggerBrowserDownload(getDirectBrowserDownloadUrl(url.trim(), dm, downloadOptions?.title || ''));
      setLogs(prev => [...prev, { text: '⬇ Streaming directly to your browser Downloads folder (not saved on server).', type: 'download_done', time: new Date().toLocaleTimeString() }]);
      return;
    }
    setDownloading(true); setDownloadProgress(0); setLogs([]);
    const r = await fetch(`${API}/api/download-media`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, items, downloadMode: dm }) });
    const d = await r.json();
    if (!r.ok) { setDownloading(false); setLogs(prev => [...prev, { text: d.error || 'Failed.', type: 'download_error', time: new Date().toLocaleTimeString() }]); return; }
    setDownloadState(d.download || null);
    setDownloading(isBusyStatus(d.download?.status));
    fetchFiles();
  };

  const handleDownload = async (e) => {
    e.preventDefault();
    if (!downloadUrl.trim()) return;
    setInspecting(true);
    const r = await fetch(`${API}/api/inspect-media`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: downloadUrl.trim() }) });
    const d = await r.json();
    setInspecting(false);
    if (!r.ok) { setLogs(prev => [...prev, { text: d.error || 'Failed.', type: 'download_error', time: new Date().toLocaleTimeString() }]); return; }
    if (d.mode === 'selection' && d.page) {
      setDownloadOptions(d.page); setSelectedQuality(d.page.qualities?.[0]?.quality || ''); setSelectedItemIds([]);
      setLogs(prev => [...prev, { text: 'Choose files to download.', type: 'download_selection', time: new Date().toLocaleTimeString() }]);
      return;
    }
    resetSelectionPicker();
    await startDownloadRequest({ url: downloadUrl.trim(), downloadMode });
    setDownloadUrl('');
  };

  const handleGetDownloadOptions = async (url) => {
    setTab('downloader'); setDownloadUrl(url); setInspecting(true);
    try {
      const r = await fetch(`${API}/api/inspect-media`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const d = await r.json();
      setInspecting(false);
      if (!r.ok) { setLogs(prev => [...prev, { text: d.error || 'Failed.', type: 'download_error', time: new Date().toLocaleTimeString() }]); return; }
      if (d.mode === 'selection' && d.page) { setDownloadOptions(d.page); setSelectedQuality(d.page.qualities?.[0]?.quality || ''); setSelectedItemIds([]); }
      else { resetSelectionPicker(); await startDownloadRequest({ url, downloadMode }); setDownloadUrl(''); }
    } catch (err) { setInspecting(false); setLogs(prev => [...prev, { text: err.message, type: 'download_error', time: new Date().toLocaleTimeString() }]); }
  };

  const handleWatchTrailer = async (title) => {
    setTrailerLoading(title);
    try {
      const r = await fetch(`${API}/api/trailer?title=${encodeURIComponent(title)}`);
      const d = await r.json();
      if (d.success && d.embedUrl) {
        setTrailerModal({ title, embedUrl: d.embedUrl, ytTitle: d.title, channel: d.channel });
      } else {
        // Fallback: open YouTube search in new tab
        window.open(d.fallbackUrl || `https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' official trailer')}`, '_blank');
      }
    } catch (err) {
      window.open(`https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' trailer')}`, '_blank');
    } finally {
      setTrailerLoading(null);
    }
  };


  const handleDownloadUrlChange = (e) => {
    setDownloadUrl(e.target.value);
    if (downloadOptions?.sourceUrl && downloadOptions.sourceUrl !== e.target.value) resetSelectionPicker();
  };
  const handleQualityChange = (q) => { setSelectedQuality(q); setSelectedItemIds([]); };
  const handleToggleItem = (id) => setSelectedItemIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const handleToggleAllVisible = () => {
    if (!activeQualityGroup) return;
    if (allVisibleSelected) { setSelectedItemIds([]); return; }
    setSelectedItemIds(activeQualityGroup.items.filter(i => !i.isFolder).map(i => i.id));
  };
  const handleDownloadSelected = async () => {
    if (!selectedDownloadItems.length) { setLogs(prev => [...prev, { text: 'Select at least one file.', type: 'download_error', time: new Date().toLocaleTimeString() }]); return; }
    await startDownloadRequest({ url: downloadOptions?.sourceUrl || downloadUrl.trim(), items: selectedDownloadItems, downloadMode });
  };
  const [cancelConfirm, setCancelConfirm] = React.useState(false);
  const handleStopDownload = async () => {
    const r = await fetch(`${API}/api/download-stop`, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) { setLogs(prev => [...prev, { text: d.error || 'Cannot stop.', type: 'download_error', time: new Date().toLocaleTimeString() }]); return; }
    setDownloadState(d.download || null); setDownloading(isBusyStatus(d.download?.status)); fetchFiles();
  };
  const handleCancelDownload = async () => {
    setCancelConfirm(false);
    const r = await fetch(`${API}/api/download-cancel`, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) { setLogs(prev => [...prev, { text: d.error || 'Cannot cancel.', type: 'download_error', time: new Date().toLocaleTimeString() }]); return; }
    setDownloadState(null); setDownloading(false); setDownloadProgress(0);
    setLogs(prev => [...prev, { text: '🚫 Download cancelled and queue cleared.', type: 'download_error', time: new Date().toLocaleTimeString() }]);
    fetchFiles();
  };
  const handleResumeDownload = async () => {
    const r = await fetch(`${API}/api/download-resume`, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) { setLogs(prev => [...prev, { text: d.error || 'Cannot resume.', type: 'download_error', time: new Date().toLocaleTimeString() }]); return; }
    setDownloadState(d.download || null); setDownloading(isBusyStatus(d.download?.status)); fetchFiles();
  };
  const loadMetadata = async () => {
    if (!studioFile) return;
    const r = await fetch(`${API}/api/metadata`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filePath: studioFile }) });
    const d = await r.json();
    if (d.success) setMetadata(d.metadata);
  };
  const studioAction = async (endpoint, extraBody = {}) => {
    if (!studioFile) return alert('Select a file first!');
    const r = await fetch(`${API}/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inputPath: studioFile, ...extraBody }) });
    const d = await r.json();
    if (d.message) setLogs(prev => [...prev, { text: `⏳ ${d.message}`, type: 'studio', time: new Date().toLocaleTimeString() }]);
  };

  // ── Derived State ───────────────────────────────────────────────────────────
  const activeDownload = downloadState;
  const downloadEntries = buildDownloadEntries(files, activeDownload);
  const activePercent = activeDownload?.percent ?? downloadProgress;
  const qualityGroups = downloadOptions?.qualities || [];
  const activeQualityGroup = qualityGroups.find(g => g.quality === selectedQuality) || qualityGroups[0] || null;
  const selectedDownloadItems = activeQualityGroup ? activeQualityGroup.items.filter(i => selectedItemIds.includes(i.id)) : [];
  const allVisibleSelected = Boolean(
    activeQualityGroup?.items.filter(i => !i.isFolder).length && 
    activeQualityGroup.items.filter(i => !i.isFolder).every(i => selectedItemIds.includes(i.id))
  );
  const totalFiles = flattenFiles(files).filter(n => n.type === 'file').length;
  const totalSize = flattenFiles(files).filter(n => n.type === 'file').reduce((s, n) => s + (n.size || 0), 0);

  // Filtered movies (with strict client-side year safeguard)
  const filteredMovies = useMemo(() => {
    const curCat = ALL_INDUSTRIES_FLAT.find(i => i.id === releasesLanguage);
    const activeNumericYears = releasesYears.filter(y => /^\d{4}$/.test(String(y)));
    const enforceYear = curCat?.hasYears !== false && activeNumericYears.length > 0 && !releasesYears.includes('All') && !releasesYears.includes('all');
    let result = releases.filter(movie => {
      if (enforceYear) {
        const parsedYr = String(
          movie.year ||
          (movie.releaseDate && /\b(19\d{2}|20\d{2})\b/.exec(movie.releaseDate)?.[1]) ||
          (movie.title && /\b(19\d{2}|20\d{2})\b/.exec(movie.title)?.[1]) ||
          ''
        );
        if (!activeNumericYears.includes(parsedYr)) return false;
      }
      const q = deferredFilterText.trim().toLowerCase();
      const matchText = !q ||
        movie.title.toLowerCase().includes(q) ||
        (movie.cast && movie.cast.toLowerCase().includes(q)) ||
        (movie.studio && movie.studio.toLowerCase().includes(q));
      const matchMonth = !filterMonth || movie.releaseDate?.startsWith(filterMonth);
      const matchStudio = !filterStudio || movie.studio === filterStudio;
      let matchCollection = true;
      if (filterCollection === 'sequel') matchCollection = /\b(?:2|3|4|5|6|7|8|9|part|chapter|return|universe|sequel|ii|iii|iv|v|vi)\b/i.test(movie.title);
      else if (filterCollection === 'major') { const s = (movie.studio || '').toLowerCase(); matchCollection = s.includes('disney') || s.includes('universal') || s.includes('warner') || s.includes('paramount') || s.includes('netflix') || s.includes('sony') || s.includes('marvel') || s.includes('yash raj') || s.includes('dharma'); }
      let matchLetter = true;
      if (filterLetter) { const fc = movie.title.trim()[0]?.toUpperCase() || ''; matchLetter = filterLetter === '#' ? /\d/.test(fc) : fc === filterLetter; }
      // Source filter
      let matchSource = true;
      if (filterSource === 'IsaiDub') matchSource = movie.studio?.includes('IsaiDub');
      else if (filterSource === 'MoviesDada') matchSource = movie.studio?.includes('MoviesDada');
      else if (filterSource === 'Isaimini') matchSource = movie.studio?.includes('Isaimini');
      // Quality filter
      let matchQuality = true;
      if (filterQuality) {
        const combined = `${movie.title} ${movie.studio || ''} ${movie.cast || ''}`.toLowerCase();
        if (filterQuality === 'HD') matchQuality = combined.includes('hd') || combined.includes('hdrip') || combined.includes('720p') || combined.includes('1080p') || combined.includes('bluray');
        else if (filterQuality === '4K') matchQuality = combined.includes('4k') || combined.includes('2160p') || combined.includes('uhd');
        else if (filterQuality === 'WebRip') matchQuality = combined.includes('webrip') || combined.includes('web-dl') || combined.includes('webdl') || combined.includes('web dl');
        else if (filterQuality === 'CAM') matchQuality = combined.includes('cam') || combined.includes('hdcam') || combined.includes('camrip') || combined.includes('ts ');
      }
      // Watchlist & Dubbed toggles
      const wlMatch = !filterWatchlistOnly || watchlist.some(w =>
        (w.movie_key && (w.movie_key === (movie.id || movie.downloadUrl || movie.wikiUrl || `${movie.title}-${movie.year || ''}`))) ||
        (w.title || '').toLowerCase() === (movie.cleanTitle || movie.title || '').toLowerCase()
      );
      const dubbedMatch = !filterDubbedOnly || /\b(dubbed|dual audio|multi audio|tamil|telugu|hindi)\b/i.test(`${movie.title} ${movie.industry || ''} ${movie.studio || ''}`);
      return matchText && matchMonth && matchStudio && matchCollection && matchLetter && matchSource && matchQuality && wlMatch && dubbedMatch;
    });
    // Sort by full release date (year + month + day)
    const MONTH_NUM = {
      january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
      may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
      september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
    };
    const getReleaseSortKey = (m) => {
      const yr = parseInt(m.year || (m.title && /\b(19\d{2}|20\d{2})\b/.exec(m.title)?.[1]) || '0', 10) || 0;
      const rd = String(m.releaseDate || '').toLowerCase();
      let mo = 0;
      let dy = 0;
      const mMatch = rd.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\b/);
      if (mMatch) mo = MONTH_NUM[mMatch[1]] || 0;
      const dMatch = rd.match(/\b(\d{1,2})\b/);
      if (dMatch) dy = parseInt(dMatch[1], 10) || 0;
      return yr * 10000 + mo * 100 + dy;
    };

    if (filterSort === 'newest') result = [...result].sort((a, b) => getReleaseSortKey(b) - getReleaseSortKey(a));
    else if (filterSort === 'oldest') result = [...result].sort((a, b) => getReleaseSortKey(a) - getReleaseSortKey(b));
    else if (filterSort === 'az') result = [...result].sort((a, b) => (a.cleanTitle || a.title || '').localeCompare(b.cleanTitle || b.title || ''));
    else if (filterSort === 'za') result = [...result].sort((a, b) => (b.cleanTitle || b.title || '').localeCompare(a.cleanTitle || a.title || ''));

    // Phase 2 additive advanced filters
    const discAdv = getTabAdvFilters('discovery');
    const dlSet = new Set(flattenFiles(files).filter(f => f.type === 'file').map(f => f.name.toLowerCase()));
    const wlSet = new Set(watchlist.flatMap(w => [w.movie_key, (w.title || '').toLowerCase()]).filter(Boolean));
    return applyAdvancedFilters(result, discAdv, {
      getKey: getMovieKey,
      downloadedSet: dlSet,
      watchlistSet: wlSet,
      watchedMap,
      watchProgressMap,
      userMetaMap,
    });
  }, [releases, releasesYears, releasesLanguage, deferredFilterText, filterMonth, filterStudio, filterCollection, filterLetter, filterSource, filterSort, filterQuality, filterWatchlistOnly, filterDubbedOnly, watchlist, files, watchedMap, watchProgressMap, userMetaMap, getTabAdvFilters, getMovieKey]);

  // Paginated slice — only render what's visible
  const visibleMovies = useMemo(() => filteredMovies.slice(0, moviePageSize), [filteredMovies, moviePageSize]);
  const hasMoreMovies = filteredMovies.length > moviePageSize;

  // Reset page when filters change
  useEffect(() => { setMoviePageSize(48); }, [releasesYears, deferredFilterText, filterMonth, filterStudio, filterCollection, filterLetter, filterSource, filterSort, filterQuality, releasesLanguage]);


  // Library filtered & sorted
  const filteredFiles = useMemo(() => {
    const flat = flattenFiles(files).filter(n => n.type === 'file');
    const q = librarySearch.trim().toLowerCase();
    const needsFlat = Boolean(q) || libraryType !== 'all' || librarySort !== 'default';
    if (!needsFlat) return files;
    let list = flat.filter(n => {
      if (q && !n.name.toLowerCase().includes(q)) return false;
      if (libraryType === 'video' && !/\.(mp4|mkv|webm|avi|mov)$/i.test(n.name)) return false;
      if (libraryType === 'audio' && !/\.(mp3|m4a|flac|wav|ogg|aac)$/i.test(n.name)) return false;
      return true;
    });
    if (librarySort === 'largest') list = [...list].sort((a, b) => (b.size || 0) - (a.size || 0));
    else if (librarySort === 'az') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [files, librarySearch, libraryType, librarySort]);

  const continueWatchingItems = useMemo(() => {
    const flat = flattenFiles(files).filter(n => n.type === 'file');
    const fileSet = new Set(flat.map(f => f.path || f.name));
    return Object.entries(watchProgressMap || {})
      .filter(([fp, info]) => info && info.time > 5 && info.duration > 0 && (info.time / info.duration) < 0.95 && (fp.startsWith('http') || fileSet.has(fp)))
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .slice(0, 4)
      .map(([fp, info]) => ({
        filePath: fp,
        name: fp.split(/[\\/]/).pop() || fp,
        time: info.time,
        duration: info.duration,
        pct: Math.round((info.time / info.duration) * 100),
      }));
  }, [files, watchProgressMap]);

  // Log counts
  const errorCount = logs.filter(l => l.type?.includes('error')).length;
  const doneCount = logs.filter(l => l.type?.includes('done')).length;

  // ── Isaimini18 category groups (defined at module scope above App) ───────────

  const NAV_ITEMS = [
    { id: 'dashboard',  icon: '◈',  label: 'Dashboard' },
    { id: 'discovery',  icon: '🎬', label: 'Movie Discovery' },
    { id: 'worldwide',  icon: '🌍', label: 'Worldwide & Anime' },
    { id: 'watchlist',  icon: '⭐', label: `Watchlist (${watchlist.length})` },
    { id: 'mood',       icon: '🎭', label: 'Mood' },
    { id: 'party',      icon: '🎉', label: 'Watch Party' },
    { id: 'calendar',   icon: '📅', label: 'Calendar' },
    { id: 'sources',    icon: '🌐', label: 'Website Links' },
    { id: 'downloader', icon: '⬇', label: 'Downloader' },
    { id: 'library',    icon: '📂', label: 'Media Library' },
    { id: 'studio',     icon: '✂',  label: 'Studio' },
    { id: 'settings',   icon: '⚙️', label: 'Settings' },
    { id: 'logs',       icon: '📋', label: 'Activity Log' },
  ];

  const PLATFORM_BADGES = ['YouTube', 'Instagram', 'Facebook', 'Twitter/X', 'IsaiDub', 'Isaimini', 'Direct .mp4'];

  return (
    <div className={`app-container ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {/* ══════════ SIDEBAR ══════════ */}
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="logo-icon">🎬</div>
          <div className="logo-text">
            <span className="logo-title">CineVault</span>
            <span className="logo-sub">Media Studio</span>
          </div>
        </div>

        <div className="sidebar-section">
          <div className="sidebar-section-label">Main Menu</div>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map(({ id, icon, label }, idx) => (
            <button key={id} className={`sidebar-btn ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)} title={`${label}${idx < 9 ? ` (Alt+${idx + 1})` : ''}`}>
              <span className="s-icon">{icon}</span>
              <span className="s-label">{label}</span>
              {id === 'downloader' && downloading && <span className="s-badge pulsing">LIVE</span>}
              {id === 'sources' && sourceHealth && (
                <span className="s-badge" style={{ background: sourceHealth.online === sourceHealth.total ? 'rgba(52,211,153,0.22)' : 'rgba(251,191,36,0.22)', color: sourceHealth.online === sourceHealth.total ? 'var(--green)' : 'var(--yellow)' }}>
                  {sourceHealth.online}/{sourceHealth.total}
                </span>
              )}
              {id === 'logs' && logs.length > 0 && <span className="s-badge">{logs.length}</span>}
            </button>
          ))}
        </nav>

        {downloading && activeDownload && !sidebarCollapsed && (
          <div className="sidebar-mini-dl" onClick={() => setTab('downloader')} title="View active download">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', fontWeight: 700, marginBottom: '0.25rem' }}>
              <span style={{ color: 'var(--yellow)' }}>⬇ Downloading</span>
              <span>{Math.floor(activePercent)}%</span>
            </div>
            <div style={{ fontSize: '0.68rem', color: 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginBottom: '0.35rem' }}>
              {activeDownload.fileName || 'Preparing…'}
            </div>
            <ProgressBar percent={Math.max(0, Math.min(100, activePercent))} />
          </div>
        )}

        <div className="sidebar-footer">
          <div className="sidebar-status">
            <div className={`status-dot ${downloading ? '' : ''}`} style={{ background: downloading ? 'var(--yellow)' : 'var(--green)', boxShadow: `0 0 8px ${downloading ? 'var(--yellow)' : 'var(--green)'}` }} />
            <span>{downloading ? 'Downloading…' : 'Ready'}</span>
          </div>
          <div style={{ marginTop: '0.35rem', color: 'var(--muted)' }}>{totalFiles} files · {fmtSize(totalSize)}</div>
          <button
            type="button"
            onClick={() => setTab('settings')}
            style={{
              marginTop: '0.5rem', width: '100%', padding: '0.3rem 0.55rem', borderRadius: 8, cursor: 'pointer',
              border: `1px solid ${remoteStatus?.enabled ? 'rgba(52,211,153,0.4)' : 'var(--border)'}`,
              background: remoteStatus?.enabled ? 'rgba(52,211,153,0.12)' : 'rgba(255,255,255,0.03)',
              color: remoteStatus?.enabled ? 'var(--green)' : 'var(--text2)', fontSize: '0.7rem', fontWeight: 700,
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}
            title="Manage LAN Remote Access in Settings"
          >
            <span>📡 Remote Access</span>
            <span>{remoteStatus?.enabled ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </aside>

      {/* ══════════ MAIN ══════════ */}
      <main className="main">
        <div className="topbar">
          <div className="topbar-left" style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
            <button 
              className="btn btn-ghost btn-icon btn-sm" 
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              title="Toggle Sidebar"
              style={{ fontSize: '1.1rem', padding: 0, height: '32px', width: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              ☰
            </button>
            <h2 style={{ margin: 0 }}>{NAV_ITEMS.find(n => n.id === tab)?.label || 'CineVault'}</h2>
          </div>
          <div className="topbar-right" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            {downloading && (
              <div className="topbar-pill" style={{ borderColor: 'rgba(251,191,36,0.3)', color: 'var(--yellow)' }}>
                <div className="dot" style={{ background: 'var(--yellow)', boxShadow: '0 0 8px var(--yellow)', animation: 'pulse2 1s ease infinite' }} />
                {Math.floor(activePercent)}% · {activeDownload?.speedLabel || '—'}
              </div>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setCmdOpen(true)}
              style={{ height: '32px', padding: '0.2rem 0.6rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}
              title="Command Palette (Ctrl+K)"
            >
              <span>⌘</span><span className="hide-mobile">Search / Actions</span><kbd className="cv-kbd hide-mobile" style={{ fontSize: '0.62rem' }}>Ctrl+K</kbd>
            </button>
            <ThemeSwitcher prefs={themePrefs} onChange={(next) => { setThemePrefs(next); showToast(`Theme: ${next.mode} · ${next.accentId}`, 'info'); }} />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowShortcuts(true)}
              style={{ height: '32px', padding: '0.2rem 0.55rem' }}
              title="Keyboard Shortcuts (?)"
            >
              ⌨️ <span className="hide-mobile">?</span>
            </button>
            <button 
              className={`btn btn-sm ${isFullscreen ? 'btn-primary' : 'btn-ghost'}`} 
              onClick={toggleFullscreen}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', height: '32px', padding: '0.2rem 0.65rem' }}
              title="Toggle Cinematic Fullscreen"
            >
              <span>{isFullscreen ? '⏹ Exit Fullscreen' : '🖥 Fullscreen'}</span>
            </button>
            <div className={`topbar-pill ${isOnline ? 'net-pill-online' : 'net-pill-offline'}`}>
              <div className="dot" />
              {isOnline ? `Online · ${CURRENT_YEAR}` : `Offline (${offlineSaved.length} cached)`}
            </div>
          </div>
        </div>

        <div key={tab} className="content animate-in cv-tab-stage">

          {/* ════════════════════════════════
              DASHBOARD
          ════════════════════════════════ */}
          {tab === 'dashboard' && (
            <>
              {/* Hero welcome with rotating backdrop */}
              {(() => {
                const heroPool = [...recommendations, ...releases].filter(m => m?.posterUrl);
                const heroItem = heroPool.length > 0 ? heroPool[spotlightIdx % heroPool.length] : null;
                return (
                  <div className="cv-hero-rotator" style={{ padding: '2rem', marginBottom: '1.5rem' }}>
                    {heroItem?.posterUrl && (
                      <div className="cv-hero-bg" style={{ backgroundImage: `url(${heroItem.posterUrl})` }} />
                    )}
                    <div style={{ position: 'relative', zIndex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.6rem', fontWeight: 800, letterSpacing: '-0.03em', marginBottom: '0.35rem' }}>
                          Welcome to <span style={{ background: 'linear-gradient(90deg,var(--accent2),var(--cyan))', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>CineVault</span>
                        </div>
                        <div style={{ color: 'var(--text2)', fontSize: '0.88rem', maxWidth: 500, lineHeight: 1.6 }}>
                          Discover, download, and manage global cinema. Real-time progress, smart filters, and a full studio toolkit.
                        </div>
                        <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.25rem', flexWrap: 'wrap' }}>
                          <button className="btn btn-primary" onClick={() => setTab('discovery')}>🎬 Explore Movies</button>
                          <button className="btn btn-ghost" onClick={() => setTab('downloader')}>⬇ Download Media</button>
                          {heroItem && (
                            <button className="btn btn-ghost" onClick={() => setActiveDetailMovie(heroItem)}>✨ Featured: {heroItem.cleanTitle || heroItem.title}</button>
                          )}
                        </div>
                      </div>
                      <div style={{ fontSize: '4.5rem', opacity: 0.14, pointerEvents: 'none' }}>🎬</div>
                    </div>
                  </div>
                );
              })()}

              {/* Stats with animated counters & sparklines */}
              <div className="stats-grid">
                {[
                  { label: 'Total Files', value: totalFiles, icon: '🎬', cls: 'accent purple', spark: flattenFiles(files).filter(f => f.type === 'file').slice(0, 12).map(f => Math.max(1, Math.round((f.size || 0) / (1024 * 1024)))) },
                  { label: 'Storage Used', value: fmtSize(totalSize), icon: '💾', cls: 'cyan cyan', spark: [12, 24, 38, 45, 62, Math.max(10, Math.round(totalSize / (1024 * 1024 * 100)))] },
                  { label: 'Status', value: downloading ? 'Downloading' : 'Ready', icon: '⚡', cls: 'green green', spark: null },
                  { label: 'Downloads', value: history.length, icon: '📥', cls: 'yellow yellow', spark: [2, 5, 4, 9, 12, Math.max(1, history.length)] },
                  { label: 'Log Entries', value: logs.length, icon: '📋', cls: 'pink pink', spark: null },
                ].map(({ label, value, icon, cls, spark }) => {
                  const [cardCls, iconCls] = cls.split(' ');
                  return (
                    <div key={label} className={`stat-card ${cardCls}`} onClick={() => {
                      if (label === 'Total Files') setTab('library');
                      else if (label === 'Log Entries') setTab('logs');
                      else if (label === 'Downloads') setTab('downloader');
                    }}>
                      <div className={`stat-icon ${iconCls}`}>{icon}</div>
                      <div className="stat-label">{label}</div>
                      <div className="stat-value" style={{ fontSize: typeof value === 'string' && value.length > 8 ? '1.3rem' : undefined }}>
                        <AnimatedNumber value={value} />
                      </div>
                      {spark && spark.length >= 2 && (
                        <div style={{ marginTop: '0.45rem', opacity: 0.85 }}>
                          <Sparkline data={spark} color={cardCls === 'cyan' ? 'var(--cyan)' : cardCls === 'yellow' ? 'var(--yellow)' : 'var(--accent)'} height={26} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Active download widget */}
              {activeDownload && (
                <div className="card" style={{ border: '1px solid rgba(251,191,36,0.2)', background: 'rgba(251,191,36,0.04)' }}>
                  <div className="card-header">
                    <div>
                      <div className="card-title" style={{ marginBottom: 0 }}>⬇ Active Download</div>
                      <div className="card-subtitle">{activeDownload.fileName || 'Preparing…'}</div>
                    </div>
                    <span className={`badge ${downloadStatusClass(activeDownload.status)}`}>{downloadStatusLabel(activeDownload.status)}</span>
                  </div>
                  <ProgressBar percent={Math.max(0, Math.min(100, activePercent))} />
                  <div className="download-metrics">
                    {[
                      { label: 'Downloaded', val: activeDownload.downloadedLabel || '—' },
                      { label: 'Total Size', val: activeDownload.totalLabel || '—' },
                      { label: 'Speed', val: activeDownload.speedLabel || '—' },
                      { label: 'ETA', val: activeDownload.etaLabel || '—' },
                    ].map(m => (
                      <div key={m.label} className="download-metric">
                        <span className="metric-label">{m.label}</span>
                        <span className="metric-value">{m.val}</span>
                      </div>
                    ))}
                  </div>
                  <div className="download-actions-row">
                    {activeDownload.canStop && <button className="btn btn-ghost btn-sm" onClick={handleStopDownload}>⏹ Stop</button>}
                    {activeDownload.canResume && <button className="btn btn-primary btn-sm" onClick={handleResumeDownload}>▶ Resume</button>}
                    <button className="btn btn-ghost btn-sm" onClick={() => setTab('downloader')}>View Full →</button>
                  </div>
                </div>
              )}

              {/* Quick Actions */}
              <div className="card">
                <div className="card-title">⚡ Quick Actions</div>
                <div className="quick-actions">
                  {[
                    { icon: '🎬', label: 'Discover Movies',  color: 'rgba(124,106,247,0.15)', tab: 'discovery' },
                    { icon: '⬇', label: 'Download Media',   color: 'rgba(52,211,153,0.15)',  tab: 'downloader' },
                    { icon: '📂', label: 'Browse Library',   color: 'rgba(34,211,238,0.15)', tab: 'library' },
                    { icon: '✂',  label: 'Open Studio',      color: 'rgba(251,191,36,0.15)', tab: 'studio' },
                    { icon: '📋', label: 'Activity Log',      color: 'rgba(244,114,182,0.15)', tab: 'logs' },
                  ].map(qa => (
                    <button key={qa.label} className="qa-btn" onClick={() => setTab(qa.tab)}>
                      <div className="qa-icon" style={{ background: qa.color }}>{qa.icon}</div>
                      {qa.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Enhanced Dashboard Analytics & Charts */}
              <DashboardAnalytics
                files={files}
                history={history}
                watchlist={watchlist}
                watchProgressMap={watchProgressMap}
                watchedMap={watchedMap}
                releases={releases}
                fmtSize={fmtSize}
                onOpenMovie={setActiveDetailMovie}
              />

              {/* Feature 1: Dashboard Mood Picks Row */}
              <div className="m3-card" style={{ marginBottom: '1.5rem' }}>
                <div className="card-header" style={{ marginBottom: '0.75rem' }}>
                  <div>
                    <div className="card-title" style={{ marginBottom: 0 }}>🎭 Mood Picks</div>
                    <div className="card-subtitle">Jump straight into recommendations tailored to how you feel right now</div>
                  </div>
                  <button className="btn btn-primary btn-sm" onClick={() => setTab('mood')}>🎭 Open Mood Picker →</button>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {[['😊 Happy', '#fbbf24'], ['⚡ Thrilled', '#a78bfa'], ['💖 Romantic', '#f472b6'], ['💥 Action Rush', '#f43f5e'], ['🌀 Mind-Bending', '#06b6d4'], ['😂 Laugh Out Loud', '#ec4899']].map(([lbl, col]) => (
                    <button
                      key={lbl}
                      className="m3-pill"
                      style={{ borderColor: `${col}55`, color: col }}
                      onClick={() => setTab('mood')}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Continue Watching */}
              {continueWatchingItems.length > 0 && (
                <div className="card" style={{ marginBottom: '1.5rem' }}>
                  <div className="card-header">
                    <div>
                      <div className="card-title" style={{ marginBottom: 0 }}>▶ Continue Watching</div>
                      <div className="card-subtitle">Pick up right where you left off</div>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0.85rem' }}>
                    {continueWatchingItems.map(item => (
                      <div key={item.filePath} className="m3-card" style={{ padding: '0.85rem', borderRadius: 14, cursor: 'pointer' }} onClick={() => setActivePlayFile(item.filePath)}>
                        <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: '0.35rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {item.name}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text2)', marginBottom: '0.5rem' }}>
                          {Math.floor(item.time / 60)}:{String(Math.floor(item.time % 60)).padStart(2, '0')} / {Math.floor(item.duration / 60)}:{String(Math.floor(item.duration % 60)).padStart(2, '0')} ({item.pct}%)
                        </div>
                        <ProgressBar percent={item.pct} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Personalized Recommendations */}
              {recommendations.length > 0 && (
                <div className="m3-card" style={{ marginBottom: '1.5rem' }}>
                  <div className="card-header" style={{ marginBottom: '0.85rem' }}>
                    <div>
                      <div className="card-title" style={{ marginBottom: 0 }}>✨ Recommended For You ({CURRENT_YEAR})</div>
                      <div className="card-subtitle">Personalized picks for {CURRENT_YEAR} based on your {prefLangLabel} & watchlist activity</div>
                    </div>
                    <button className="btn btn-ghost btn-sm" onClick={() => fetchRecommendations(String(CURRENT_YEAR))}>⟳ Refresh Picks</button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '0.85rem' }}>
                    {recommendations.slice(0, 6).map((m) => (
                      <div key={m.id || m.downloadUrl || m.wikiUrl || `${m.title}-${m.year || CURRENT_YEAR}`} className="m3-card" style={{ padding: '0.75rem', borderRadius: 14 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.86rem', marginBottom: '0.25rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {m.cleanTitle || m.title}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text2)', marginBottom: '0.55rem' }}>
                          {m.year || CURRENT_YEAR} · {m.industry || prefLangLabel}
                        </div>
                        <div style={{ display: 'flex', gap: '0.4rem' }}>
                          <button className="btn btn-xs btn-primary" onClick={() => { trackActivity(m, 'download'); setDownloadUrl(m.downloadUrl || ''); setTab('downloader'); }}>⬇ Get</button>
                          <button className="btn btn-xs btn-ghost" onClick={() => { enqueueDownloadUrl(m.downloadUrl || '', m.cleanTitle || m.title); }}>➕ Queue</button>
                          <button className="btn btn-xs btn-ghost" onClick={() => toggleWatchlist(m)}>⭐ Save</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* History */}
              <div className="card">
                <div className="card-header">
                  <div className="card-title" style={{ marginBottom: 0 }}>📋 Download History</div>
                  <span className="badge badge-purple">{history.length}</span>
                </div>
                {history.length === 0
                  ? <p style={{ color: 'var(--muted)', fontSize: '0.875rem', textAlign: 'center', padding: '2rem 0' }}>No history yet. Start downloading!</p>
                  : <div className="history-list">
                      {history.slice(0, 12).map((h, i) => (
                        <div key={i} className="history-item" onClick={() => { setDownloadUrl(h.url); setTab('downloader'); }}>
                          {h.poster && <img src={h.poster} alt="" className="history-thumb" />}
                          {!h.poster && <div className="history-thumb" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', background: 'var(--surface3)' }}>🎬</div>}
                          <div className="history-info">
                            <div className="history-title">{h.title || 'Untitled'}</div>
                            <div className="history-url">{h.url}</div>
                          </div>
                          <div className="history-date">{new Date(h.created_at).toLocaleDateString()}</div>
                        </div>
                      ))}
                    </div>
                }
              </div>
            </>
          )}

          {/* ════════════════════════════════
              DOWNLOADER
          ════════════════════════════════ */}
          {tab === 'downloader' && (
            <>
              <div className="card">
                <div className="card-header">
                  <div>
                    <div className="card-title" style={{ marginBottom: 0 }}>⬇ Universal Media Downloader</div>
                    <div className="card-subtitle">Powered by yt-dlp · 1000+ sites supported</div>
                  </div>
                  {downloading && <span className="badge badge-yellow pulsing">● Downloading</span>}
                </div>

                <div className="platform-tags">
                  {PLATFORM_BADGES.map(p => <span key={p} className="badge badge-purple">{p}</span>)}
                  <span className="badge badge-cyan">+ 1000 more</span>
                </div>

                <form onSubmit={handleDownload} style={{ marginTop: '1.25rem' }}>
                  <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                    <div className="url-input-wrap" style={{ flex: 1 }}>
                      <span className="url-input-icon">🔗</span>
                      <input
                        type="url" value={downloadUrl} onChange={handleDownloadUrlChange} required
                        placeholder="Paste YouTube, Instagram, IsaiDub, direct .mp4 URL…"
                      />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', flexShrink: 0 }}>
                      <label style={{ fontSize: '0.7rem', fontWeight: 600, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Format</label>
                      <select value={downloadMode} onChange={e => setDownloadMode(e.target.value)} style={{ padding: '0.7rem 1rem', background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text)', fontFamily: 'inherit', fontSize: '0.88rem', outline: 'none' }}>
                        <option value="video">🎬 Video (MP4)</option>
                        <option value="video_no_audio">🔇 Video (No Audio)</option>
                        <option value="audio">🎵 Audio (MP3)</option>
                      </select>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'flex-end', gap: '0.5rem' }}>
                      <button type="submit" className="btn btn-success" disabled={downloading || inspecting} style={{ height: '42px', minWidth: 160 }}>
                        {inspecting ? <><span className="spinner">⟳</span> Inspecting…</> : downloading ? <><span className="spinner">⟳</span> Downloading…</> : '⬇ Inspect & Start'}
                      </button>
                      <button type="button" className="btn btn-ghost" style={{ height: '42px' }} onClick={() => { if (downloadUrl.trim()) { enqueueDownloadUrl(downloadUrl.trim(), downloadUrl.trim(), downloadMode); setDownloadUrl(''); } }} title="Add URL to Batch Queue">
                        ➕ Queue
                      </button>
                      <button type="button" className={`btn ${showBatchBox ? 'btn-primary' : 'btn-ghost'}`} style={{ height: '42px' }} onClick={() => setShowBatchBox(v => !v)}>
                        📋 Batch ({urlQueue.length})
                      </button>
                    </div>
                  </div>
                  {showBatchBox && (
                    <div style={{ marginBottom: '1rem', padding: '0.85rem', background: 'var(--surface2)', borderRadius: 12, border: '1px solid var(--border)' }}>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.45rem', color: 'var(--text2)' }}>
                        Paste multiple URLs (one per line) to queue them automatically:
                      </div>
                      <textarea
                        rows={3}
                        value={batchUrlsText}
                        onChange={e => setBatchUrlsText(e.target.value)}
                        placeholder="https://youtube.com/watch?v=...&#10;https://isaidub.green/movie/..."
                        style={{ width: '100%', padding: '0.6rem', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', fontFamily: 'inherit', fontSize: '0.82rem', marginBottom: '0.5rem' }}
                      />
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-primary btn-sm" onClick={addBatchUrlsToQueue}>➕ Add Lines to Queue</button>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--text2)', cursor: 'pointer' }}>
                          <input type="checkbox" checked={autoRunQueue} onChange={e => setAutoRunQueue(e.target.checked)} />
                          Auto-start next queued item
                        </label>
                        {urlQueue.length > 0 && (
                          <button type="button" className="btn btn-ghost btn-sm" style={{ color: '#f87171', marginLeft: 'auto' }} onClick={() => setUrlQueue([])}>🗑 Clear Queue</button>
                        )}
                      </div>
                    </div>
                  )}
                  {urlQueue.length > 0 && (
                    <div style={{ marginBottom: '1rem', padding: '0.75rem', background: 'rgba(124,106,247,0.06)', borderRadius: 12, border: '1px solid rgba(124,106,247,0.2)' }}>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.4rem' }}>⏳ Queued URLs ({urlQueue.length})</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxHeight: 150, overflowY: 'auto' }}>
                        {urlQueue.map((q, idx) => (
                          <div
                            key={q.id}
                            draggable
                            onDragStart={() => setDragQueueIdx(idx)}
                            onDragOver={e => e.preventDefault()}
                            onDrop={() => {
                              if (dragQueueIdx === null || dragQueueIdx === idx) return;
                              setUrlQueue(prev => {
                                const copy = [...prev];
                                const [moved] = copy.splice(dragQueueIdx, 1);
                                copy.splice(idx, 0, moved);
                                return copy;
                              });
                              setDragQueueIdx(null);
                            }}
                            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', background: 'var(--surface2)', padding: '0.35rem 0.6rem', borderRadius: 8, cursor: 'grab' }}
                          >
                            <span style={{ color: 'var(--muted)' }}>⠿ #{idx + 1}</span>
                            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{q.title}</span>
                            <button type="button" className="btn btn-xs btn-primary" onClick={() => { setUrlQueue(prev => prev.filter(x => x.id !== q.id)); handleGetDownloadOptions(q.url); }}>▶ Now</button>
                            <button type="button" className="btn btn-xs btn-ghost" style={{ color: '#f87171' }} onClick={() => setUrlQueue(prev => prev.filter(x => x.id !== q.id))}>✕</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* Server-Enforced Engine Controls (Concurrency, Speed Limit, Persistent Scheduler) */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', alignItems: 'center', marginBottom: '0.85rem', padding: '0.6rem 0.75rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)', fontSize: '0.74rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', color: 'var(--text2)' }}>
                      ⚡ Concurrency:
                      <select
                        value={dlConcurrency}
                        onChange={e => { const v = +e.target.value; setDlConcurrency(v); syncDownloadSettings({ maxConcurrent: v }); showToast(`Max concurrency set to ${v}`, 'info'); }}
                        style={{ padding: '0.22rem 0.45rem', borderRadius: 6, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.73rem' }}
                      >
                        <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
                      </select>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', color: 'var(--text2)' }}>
                      🚀 Speed Limit:
                      <input
                        type="text"
                        value={dlSpeedLimit}
                        onChange={e => setDlSpeedLimit(e.target.value)}
                        onBlur={() => { syncDownloadSettings({ speedLimit: dlSpeedLimit }); showToast(dlSpeedLimit ? `Speed limit: ${dlSpeedLimit}/s` : 'Speed limit: Unlimited', 'info'); }}
                        placeholder="Unlimited (e.g. 5M)"
                        style={{ width: 130, padding: '0.22rem 0.45rem', borderRadius: 6, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.73rem' }}
                      />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', color: 'var(--text2)' }}>
                      ⏰ Schedule:
                      <input type="time" value={dlScheduleTime} onChange={e => setDlScheduleTime(e.target.value)} style={{ padding: '0.22rem 0.4rem', borderRadius: 6, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.73rem' }} />
                    </label>
                    <button type="button" className="btn btn-xs btn-primary" onClick={handleScheduleUrl}>⏰ Schedule URL</button>
                    {typeof Notification !== 'undefined' && Notification.permission === 'default' && (
                      <button type="button" className="btn btn-xs btn-ghost" onClick={() => Notification.requestPermission()}>🔔 Enable Alerts</button>
                    )}
                    {activeDownload?.status === 'error' && (
                      <button type="button" className="btn btn-xs btn-success" onClick={handleRetryDownload}>🔁 Retry Failed</button>
                    )}
                  </div>
                  {scheduledDownloads.length > 0 && (
                    <div style={{ marginBottom: '0.9rem', padding: '0.65rem 0.75rem', borderRadius: 10, background: 'rgba(34,211,238,0.06)', border: '1px solid rgba(34,211,238,0.22)' }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 800, marginBottom: '0.4rem' }}>⏰ Scheduled Downloads ({scheduledDownloads.length})</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                        {scheduledDownloads.map(s => (
                          <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.75rem', background: 'var(--surface2)', padding: '0.35rem 0.6rem', borderRadius: 8 }}>
                            <span className={`badge ${s.status === 'failed' ? 'badge-red' : s.status === 'running' ? 'badge-yellow' : s.status === 'completed' ? 'badge-green' : 'badge-cyan'}`} style={{ textTransform: 'capitalize' }}>
                              {s.status}
                            </span>
                            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title || s.url}</span>
                            <span style={{ color: 'var(--muted)', fontSize: '0.7rem' }}>{new Date(s.run_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            <button type="button" className="btn btn-xs btn-ghost" style={{ color: 'var(--red)' }} onClick={async () => { await fetch(`${API}/api/download-schedule/${s.id}`, { method: 'DELETE' }); fetchScheduledDownloads(); }}>✕</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {downloading && <ProgressBar percent={downloadProgress} />}
                </form>

                {/* Quality Picker */}
                {downloadOptions && (
                  <div className="download-section">
                    <div className="download-section-head">
                      <span>{downloadOptions.title || 'Choose Quality & Files'}</span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={resetSelectionPicker}>✕ Clear</button>
                    </div>
                    <div className="selection-qualities">
                      {qualityGroups.map(group => (
                        <button key={group.quality} type="button" className={`quality-pill ${activeQualityGroup?.quality === group.quality ? 'active' : ''}`} onClick={() => handleQualityChange(group.quality)}>
                          <span>{group.quality}</span>
                          <span className="badge badge-purple">{group.items.length}</span>
                        </button>
                      ))}
                    </div>
                    {activeQualityGroup && (
                      <div className="selection-panel">
                        <div className="selection-toolbar">
                          <div>
                            <div className="selection-title">{activeQualityGroup.label || activeQualityGroup.quality}</div>
                            <div className="selection-subtext">{activeQualityGroup.items.length} items available</div>
                          </div>
                          <div className="selection-toolbar-actions">
                            <button type="button" className="btn btn-ghost btn-sm" onClick={handleToggleAllVisible}>{allVisibleSelected ? 'Deselect All' : 'Select All'}</button>
                            <span className="badge badge-green">{selectedDownloadItems.length} selected</span>
                          </div>
                        </div>
                        <div className="selection-list">
                          {activeQualityGroup.items.map(item => {
                            if (item.isFolder) {
                              return (
                                <div
                                  key={item.id}
                                  className="selection-item"
                                  style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}
                                  onClick={() => handleGetDownloadOptions(item.fileUrl)}
                                >
                                  <span style={{ fontSize: '1.25rem', marginRight: '0.75rem', flexShrink: 0 }}>📁</span>
                                  <div className="selection-item-main" style={{ flex: 1, minWidth: 0 }}>
                                    <div className="selection-item-title-row">
                                      <span className="selection-item-title" style={{ color: 'var(--text)' }}>{item.name}</span>
                                    </div>
                                    <div className="selection-item-meta">
                                      <span>Folder / Category page</span>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-xs"
                                    style={{ marginLeft: 'auto', flexShrink: 0 }}
                                    onClick={(e) => { e.stopPropagation(); handleGetDownloadOptions(item.fileUrl); }}
                                  >
                                    Browse →
                                  </button>
                                </div>
                              );
                            }
                            return (
                              <div key={item.id} className={`selection-item ${selectedItemIds.includes(item.id) ? 'selected' : ''}`} style={{ display: 'flex', alignItems: 'center' }}>
                                <label style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 0, cursor: 'pointer', margin: 0 }}>
                                  <input type="checkbox" checked={selectedItemIds.includes(item.id)} onChange={() => handleToggleItem(item.id)} style={{ marginRight: '0.75rem' }} />
                                  <div className="selection-item-main" style={{ flex: 1, minWidth: 0 }}>
                                    <div className="selection-item-title-row">
                                      <span className="selection-item-title">{item.name}</span>
                                      {item.sizeLabel && <span className="badge badge-purple" style={{ marginLeft: '0.4rem' }}>{item.sizeLabel}</span>}
                                    </div>
                                    <div className="selection-item-meta">
                                      <span>{item.quality}</span>
                                      {item.hits && <span>{item.hits} hits</span>}
                                    </div>
                                  </div>
                                </label>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-xs"
                                  style={{ marginLeft: 'auto', flexShrink: 0 }}
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    setLogs(prev => [...prev, { text: `Resolving stream link for: ${item.name}`, type: 'download_progress', time: new Date().toLocaleTimeString() }]);
                                    try {
                                      const res = await fetch(`${API}/api/resolve-stream?url=${encodeURIComponent(item.fileUrl)}`);
                                      const d = await res.json();
                                      if (d.success && d.streamUrl) {
                                        setActivePlayFile(d.streamUrl);
                                      } else {
                                        alert('Could not resolve stream URL');
                                      }
                                    } catch (err) {
                                      alert('Error: ' + err.message);
                                    }
                                  }}
                                >
                                  ▶ Watch
                                </button>
                              </div>
                            );
                          })}
                        </div>
                        <div className="download-actions-row" style={{ marginTop: '1rem' }}>
                          <button type="button" className="btn btn-success" disabled={!selectedDownloadItems.length || downloading} onClick={handleDownloadSelected}>
                            ⬇ Download {selectedDownloadItems.length > 0 ? `(${selectedDownloadItems.length})` : 'Selected'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Active Download Panel */}
                <div className="download-section">
                  <div className="download-section-head">
                    <span>Current Download</span>
                    {activeDownload && <span className={`badge ${downloadStatusClass(activeDownload.status)}`}>{downloadStatusLabel(activeDownload.status)}</span>}
                  </div>
                  {!activeDownload
                    ? <p style={{ color: 'var(--muted)', fontSize: '0.875rem' }}>No active download. Paste a URL above and click Inspect & Start.</p>
                    : <div className="download-status-panel">
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.65rem' }}>
                          {activeDownload.selectedQuality && <span className="badge badge-purple">{activeDownload.selectedQuality}</span>}
                          {activeDownload.queueTotal > 1 && <span className="badge badge-cyan">File {activeDownload.queueIndex} of {activeDownload.queueTotal}</span>}
                        </div>
                        <div className="download-file-name">{activeDownload.fileName || activeDownload.title || 'Preparing…'}</div>
                        <div className="download-file-path" title={activeDownload.filePath || activeDownload.outputPath}>{activeDownload.filePath || activeDownload.outputPath || activeDownload.sourceUrl}</div>
                        <div className="download-metrics">
                          {[
                            { label: 'Downloaded', val: activeDownload.downloadedLabel || fmtSize(activeDownload.downloadedBytes) },
                            { label: 'Total Size', val: activeDownload.totalLabel || '—' },
                            { label: 'Speed', val: activeDownload.speedLabel || '—' },
                            { label: 'ETA', val: activeDownload.etaLabel || '—' },
                          ].map(m => (
                            <div key={m.label} className="download-metric">
                              <span className="metric-label">{m.label}</span>
                              <span className="metric-value">{m.val}</span>
                            </div>
                          ))}
                        </div>
                        <ProgressBar percent={Math.max(0, Math.min(100, activePercent || 0))} />
                        <div className="download-actions-row" style={{ marginTop: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          {/^magnet:/i.test(String(activeDownload.sourceUrl || '')) && (
                            <a href={activeDownload.sourceUrl} className="btn btn-primary" title="Open magnet directly on your PC for full internet speed">
                              🧲 Open Magnet on PC (Full Speed)
                            </a>
                          )}
                          {activeDownload.canStop && <button className="btn btn-ghost" onClick={handleStopDownload}>⏹ Stop</button>}
                          {activeDownload.canResume && <button className="btn btn-primary" onClick={handleResumeDownload}>▶ Resume</button>}
                          {!cancelConfirm
                            ? <button className="btn btn-cancel-dl" onClick={() => setCancelConfirm(true)}>
                                <span className="cancel-icon">✕</span> Cancel Download
                              </button>
                            : <div className="cancel-confirm-row">
                                <span className="cancel-confirm-text">⚠ Cancel &amp; clear queue?</span>
                                <button className="btn btn-cancel-dl btn-cancel-confirm" onClick={handleCancelDownload}>Yes, Cancel</button>
                                <button className="btn btn-ghost btn-sm" onClick={() => setCancelConfirm(false)}>Keep</button>
                              </div>
                          }
                        </div>
                      </div>
                  }
                </div>

                {/* Download queue */}
                {downloadEntries.length > 0 && (
                  <div className="download-section">
                    <div className="download-section-head">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                        <span>Download Queue</span>
                        <span className="badge badge-purple">{downloadEntries.length}</span>
                      </div>
                      <button className="btn btn-cancel-dl btn-sm" style={{ fontSize: '0.75rem', padding: '0.35rem 0.85rem' }} onClick={() => setCancelConfirm(true)}>
                        ✕ Cancel All
                      </button>
                    </div>
                    <div className="download-entry-list">
                      {downloadEntries.map((entry, idx) => (
                        <div key={entry.path} className={`download-entry-row ${entry.isTracked ? 'entry-active' : ''}`}>
                          <div className="download-entry-main">
                            <div className="download-entry-top">
                              <span className="download-entry-name">{entry.name}</span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <span className={`badge ${downloadStatusClass(entry.status)}`}>{downloadStatusLabel(entry.status)}</span>
                                {(entry.isTracked || entry.status === 'queued') && (
                                  <button
                                    className="btn-queue-cancel"
                                    title="Cancel this download"
                                    onClick={() => handleCancelDownload()}
                                  >✕</button>
                                )}
                              </div>
                            </div>
                            <div className="download-file-path" title={entry.path}>{entry.path}</div>
                            <div className="download-entry-meta">
                              <span>{entry.downloadedLabel || fmtSize(entry.size)}</span>
                              <span>{entry.totalLabel || '—'}</span>
                              {entry.isTracked && <span style={{ color: 'var(--accent)' }}>{Math.floor(entry.percent || 0)}%</span>}
                            </div>
                            {entry.isTracked && <ProgressBar percent={Math.max(0, Math.min(100, entry.percent || 0))} />}
                          </div>
                          {entry.isTracked && (
                            <div className="download-entry-actions">
                              {activeDownload?.canStop && <button className="btn btn-ghost btn-sm" onClick={handleStopDownload}>⏹</button>}
                              {activeDownload?.canResume && <button className="btn btn-primary btn-sm" onClick={handleResumeDownload}>▶</button>}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Live log */}
              <div className="card">
                <div className="card-header">
                  <div className="card-title" style={{ marginBottom: 0 }}>📡 Live Download Log</div>
                  <button className="btn btn-ghost btn-sm" onClick={() => setLogs([])}>Clear</button>
                </div>
                <div className="progress-log" ref={logsRef}>
                  {logs.length === 0
                    ? <span style={{ color: 'var(--muted)' }}>Waiting for download activity…</span>
                    : logs.map((l, i) => (
                        <div key={i} className={`log-line ${l.type || ''}`}>
                          <span className="log-time">{l.time || ''}</span>
                          <span>{l.text}</span>
                        </div>
                      ))
                  }
                </div>
              </div>
            </>
          )}

          {/* ════════════════════════════════
              LIBRARY
          ════════════════════════════════ */}
          {tab === 'library' && (
            <>
              <div className="card">
                <div className="card-header">
                  <div>
                    <div className="card-title" style={{ marginBottom: 0 }}>📂 Media Library</div>
                    <div className="card-subtitle">{totalFiles} files · {fmtSize(totalSize)}</div>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={fetchFiles}>🔄 Refresh</button>
                </div>

                <div className="library-toolbar" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
                  <div className="library-search">
                    <span className="library-search-icon">🔍</span>
                    <input
                      type="text" value={librarySearch}
                      onChange={e => setLibrarySearch(e.target.value)}
                      placeholder="Filter files by name… (Ctrl+K)"
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'wrap' }}>
                    {['all', 'video', 'audio'].map(t => (
                      <button key={t} className={`btn btn-xs ${libraryType === t ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setLibraryType(t)}>
                        {t === 'all' ? 'All' : t === 'video' ? '🎬 Video' : '🎵 Audio'}
                      </button>
                    ))}
                    <select value={librarySort} onChange={e => setLibrarySort(e.target.value)} style={{ padding: '0.3rem 0.6rem', background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: '0.78rem' }}>
                      <option value="default">Folder Order</option>
                      <option value="largest">Largest First</option>
                      <option value="az">Name A–Z</option>
                    </select>
                    <button className={`btn btn-xs ${libraryView === 'list' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setLibraryView('list')}>☰ List</button>
                    <button className={`btn btn-xs ${libraryView === 'grid' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setLibraryView('grid')}>⊞ Grid</button>
                  </div>
                  {librarySearch && (
                    <button className="btn btn-ghost btn-sm" onClick={() => setLibrarySearch('')}>✕ Clear</button>
                  )}
                </div>

                <LibraryToolsPanel
                  apiBase={API}
                  flatFiles={flattenFiles(files).filter(f => f.type === 'file')}
                  fmtSize={fmtSize}
                  onRefresh={fetchFiles}
                  onOpenStudio={openInStudio}
                  onPlay={setActivePlayFile}
                  onToast={showToast}
                />

                {libraryView === 'grid' ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '0.85rem' }}>
                    {flattenFiles(filteredFiles).filter(f => f.type === 'file').map((f, i) => (
                      <div key={f.path || i} className="m3-card" style={{ padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                        <div style={{ height: 96, borderRadius: 10, background: 'var(--surface3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2.4rem', cursor: 'pointer' }} onClick={() => setActivePlayFile(f.path)}>
                          {fmtExt(f.ext)}
                        </div>
                        <div style={{ fontWeight: 700, fontSize: '0.82rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={f.name}>{f.name}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text2)' }}>{fmtSize(f.size)}</div>
                        <div style={{ display: 'flex', gap: '0.35rem', marginTop: 'auto' }}>
                          <button className="btn btn-xs btn-success" onClick={() => setActivePlayFile(f.path)}>▶ Play</button>
                          <button className="btn btn-xs btn-primary" onClick={() => openInStudio(f.path)}>✂️ Studio</button>
                          <button className="btn btn-xs btn-danger" onClick={() => handleDelete(f.path)}>🗑</button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="file-list">
                    {filteredFiles.length === 0
                      ? <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--muted)' }}>
                          <div style={{ fontSize: '3rem', marginBottom: '0.75rem', opacity: 0.3 }}>📂</div>
                          <div>No files found. Start downloading to fill your library!</div>
                        </div>
                      : filteredFiles.map((f, i) => (
                          <DownloadAwareFileRow key={f.path || f.name || i} file={f} onDelete={handleDelete} onStudio={openInStudio} onPlay={setActivePlayFile} activeDownload={activeDownload} onStopDownload={handleStopDownload} onResumeDownload={handleResumeDownload} />
                        ))
                    }
                  </div>
                )}
              </div>
            </>
          )}

          {/* ════════════════════════════════
              WEBSITE SOURCES MANAGER
          ════════════════════════════════ */}
          {tab === 'sources' && (
            <WebsiteSourcesManager API={API} />
          )}

          {/* ════════════════════════════════
              MOVIE DISCOVERY
          ════════════════════════════════ */}
          {tab === 'discovery' && (
            <>
              {/* ── Hero Banner ── */}
              <div className="discovery-hero">
                <div className="discovery-hero-content">
                  <div className="discovery-title">
                    CineVault <span>Multi-Source Browser</span>
                  </div>
                  <div className="discovery-desc">
                    Browse &amp; download Tamil, Telugu, Malayalam, Bollywood, Hollywood &amp; Dubbed movies from <strong>Isaimini18</strong>, <strong>IsaiDub</strong> &amp; <strong>MoviesDada</strong> — with real posters, year filters, and quality options.
                  </div>

                  {/* Interactive Category Filters & Source Bar */}
                  <div style={{
                    display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center',
                    marginTop: '1rem', padding: '0.75rem 0.9rem', borderRadius: 14,
                    background: 'rgba(10, 12, 26, 0.55)', border: '1px solid rgba(255,255,255,0.08)',
                    backdropFilter: 'blur(12px)',
                  }}>
                    <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 180 }}>
                      <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', fontSize: '0.8rem', opacity: 0.65 }}>🔍</span>
                      <input
                        type="text"
                        value={catSearch}
                        onChange={e => setCatSearch(e.target.value)}
                        placeholder="Filter categories (anime, dubbed, series…)"
                        style={{
                          width: '100%', padding: '0.42rem 1.8rem 0.42rem 2rem', borderRadius: 999,
                          background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)',
                          color: 'var(--text)', fontSize: '0.76rem', fontFamily: 'inherit', outline: 'none',
                        }}
                      />
                      {catSearch && (
                        <button onClick={() => setCatSearch('')} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: '0.75rem' }}>✕</button>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                      {[
                        ['all', '✨ All Sources', '#22d3ee'],
                        ['Isaimini', '🟣 Isaimini', '#7c6af7'],
                        ['IsaiDub', '🟡 IsaiDub', '#f59e0b'],
                        ['MoviesDada', '🟢 MoviesDada', '#10b981'],
                        ['Worldwide', '⛩️ Worldwide', '#ec4899'],
                      ].map(([src, label, col]) => {
                        const active = catSourceFilter === src;
                        return (
                          <button
                            key={src}
                            onClick={() => setCatSourceFilter(src)}
                            style={{
                              fontSize: '0.71rem', fontWeight: 700, padding: '0.3rem 0.72rem', borderRadius: 999,
                              border: `1px solid ${active ? col : 'rgba(255,255,255,0.1)'}`,
                              background: active ? `${col}26` : 'rgba(255,255,255,0.03)',
                              color: active ? col : 'var(--text2)', cursor: 'pointer', fontFamily: 'inherit',
                              boxShadow: active ? `0 0 12px ${col}33` : 'none', transition: 'all 0.16s',
                            }}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Category Group Tabs */}
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.7rem' }}>
                    <button
                      onClick={() => setCatGroupFilter('all')}
                      style={{
                        fontSize: '0.7rem', fontWeight: 800, padding: '0.32rem 0.8rem', borderRadius: 999,
                        border: `1px solid ${catGroupFilter === 'all' ? 'var(--cyan)' : 'var(--border)'}`,
                        background: catGroupFilter === 'all' ? 'rgba(34,211,238,0.16)' : 'rgba(255,255,255,0.03)',
                        color: catGroupFilter === 'all' ? 'var(--cyan)' : 'var(--text2)', cursor: 'pointer', fontFamily: 'inherit',
                      }}
                    >
                      🌐 All Groups ({ALL_INDUSTRIES_FLAT.length})
                    </button>
                    {CAT_GROUPS.map(g => {
                      const active = catGroupFilter === g.label;
                      return (
                        <button
                          key={g.label}
                          onClick={() => setCatGroupFilter(active ? 'all' : g.label)}
                          style={{
                            fontSize: '0.7rem', fontWeight: 700, padding: '0.32rem 0.78rem', borderRadius: 999,
                            border: `1px solid ${active ? g.color : 'var(--border)'}`,
                            background: active ? `${g.color}24` : 'rgba(255,255,255,0.03)',
                            color: active ? g.color : 'var(--text2)', cursor: 'pointer', fontFamily: 'inherit',
                            transition: 'all 0.16s',
                          }}
                        >
                          {g.label} ({g.items.length})
                        </button>
                      );
                    })}
                  </div>

                  {/* ── Category groups ── */}
                  <div style={{ marginTop: '1.05rem' }}>
                    {CAT_GROUPS.filter(g => catGroupFilter === 'all' || g.label === catGroupFilter).map(group => {
                      const groupColor = group.color || 'var(--accent)';
                      const q = catSearch.trim().toLowerCase();
                      const filteredItems = group.items.filter(ind => {
                        if (catSourceFilter !== 'all' && ind.src !== catSourceFilter) return false;
                        if (q && !ind.label.toLowerCase().includes(q) && !group.label.toLowerCase().includes(q) && !(ind.src || '').toLowerCase().includes(q)) return false;
                        return true;
                      });
                      if (filteredItems.length === 0) return null;
                      return (
                        <div key={group.label} style={{ marginBottom: '0.9rem' }}>
                          <div style={{ fontSize: '0.68rem', fontWeight: 800, color: groupColor, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '0.45rem', opacity: 0.9 }}>
                            {group.label}
                          </div>
                          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                            {filteredItems.map(ind => {
                              const isActive = releasesLanguage === ind.id;
                              return (
                                <button key={ind.id}
                                  style={{
                                    padding: '0.38rem 0.85rem', borderRadius: 999, border: '1px solid',
                                    borderColor: isActive ? groupColor : 'var(--border)',
                                    background: isActive ? `${groupColor}24` : 'rgba(255,255,255,0.03)',
                                    color: isActive ? groupColor : 'var(--text2)',
                                    fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer', fontFamily: 'inherit',
                                    transition: 'all 0.18s', display: 'flex', alignItems: 'center', gap: '0.3rem',
                                    boxShadow: isActive ? `0 0 14px ${groupColor}44` : 'none',
                                  }}
                                  onClick={() => setReleasesLanguage(ind.id)}>
                                  <span>{ind.flag}</span>
                                  <span>{ind.label}</span>
                                  {ind.src && (
                                    <span style={{ fontSize: '0.6rem', opacity: 0.7, fontWeight: 600, marginLeft: 2 }}>[{ind.src}]</span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* ── Year selector ── */}
                  {(() => {
                    const curItem = ALL_INDUSTRIES_FLAT.find(i => i.id === releasesLanguage);
                    if (!curItem?.hasYears) return null;
                    // Different year ranges per source (dynamically updated for 2027+)
                    let ALL_YEARS;
                    if (releasesLanguage === 'hollywoodeng' || releasesLanguage === 'bollywood') {
                      ALL_YEARS = getDynamicYearRange(2020, false);
                    } else if (['malayalam','telugudada','tamildada','tamildubd'].includes(releasesLanguage)) {
                      ALL_YEARS = getDynamicYearRange(2015, false);
                    } else if (releasesLanguage === 'hollywood') {
                      ALL_YEARS = getDynamicYearRange(2018, false);
                    } else {
                      ALL_YEARS = getDynamicYearRange(2012, true);
                    }
                    return (
                      <div style={{ marginTop: '1.1rem', padding: '0.85rem', background: 'rgba(255,255,255,0.03)', borderRadius: 12, border: '1px solid var(--border)' }}>
                        <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.68rem', fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>📅 Years</span>
                          <button style={{ padding: '0.25rem 0.65rem', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700, border: '1px solid var(--accent)', background: 'rgba(124,106,247,0.12)', color: 'var(--accent2)', cursor: 'pointer', fontFamily: 'inherit' }}
                            onClick={() => setReleasesYears(ALL_YEARS.slice(0, 2))}>⚡ Latest 2</button>
                          <button style={{ padding: '0.25rem 0.65rem', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700, border: '1px solid var(--border)', background: 'rgba(255,255,255,0.05)', color: 'var(--text2)', cursor: 'pointer', fontFamily: 'inherit' }}
                            onClick={() => setReleasesYears([...ALL_YEARS])}>☑ All Years</button>
                          <button style={{ padding: '0.25rem 0.65rem', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700, border: '1px solid var(--border)', background: 'rgba(255,255,255,0.04)', color: 'var(--muted)', cursor: 'pointer', fontFamily: 'inherit' }}
                            onClick={() => setReleasesYears([ALL_YEARS[0]])}>✕ Reset</button>
                        </div>
                        <div style={{ display: 'flex', gap: '0.38rem', flexWrap: 'wrap' }}>
                          {ALL_YEARS.map(yr => {
                            const isChecked = releasesYears.includes(yr);
                            return (
                              <label key={yr} style={{
                                display: 'flex', alignItems: 'center', gap: '0.35rem',
                                padding: '0.3rem 0.65rem', borderRadius: 999, border: '1px solid',
                                borderColor: isChecked ? 'var(--accent)' : 'rgba(255,255,255,0.08)',
                                background: isChecked ? 'rgba(124,106,247,0.18)' : 'rgba(255,255,255,0.03)',
                                color: isChecked ? 'var(--accent2)' : 'var(--text2)',
                                fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer', fontFamily: 'inherit',
                                transition: 'all 0.15s', userSelect: 'none',
                                boxShadow: isChecked ? '0 0 8px rgba(124,106,247,0.25)' : 'none',
                              }}>
                                <input type="checkbox" checked={isChecked}
                                  style={{ accentColor: 'var(--accent)', width: 12, height: 12, cursor: 'pointer' }}
                                  onChange={e => {
                                    if (e.target.checked) setReleasesYears(prev => [...prev, yr]);
                                    else setReleasesYears(prev => prev.length > 1 ? prev.filter(y => y !== yr) : prev);
                                  }} />
                                {yr}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Search */}
              <div className="card">
                <div className="card-title">🔍 Search Download Sites</div>
                <form onSubmit={e => { e.preventDefault(); handleMovieSearch(searchQuery); }}>
                  <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <div className="url-input-wrap" style={{ flex: 1 }}>
                      <span className="url-input-icon">🔍</span>
                      <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} required placeholder="Search for Vikram, Inception, Amaran…" />
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={searchLoading} style={{ height: 42 }}>
                      {searchLoading ? <><span className="spinner">⟳</span> Searching…</> : '🔍 Search'}
                    </button>
                  </div>
                </form>

                {searchResults.length > 0 && (
                  <div style={{ marginTop: '1.25rem' }}>
                    <div className="section-header">
                      <span className="section-title">Results for "{searchQuery}"</span>
                      <span className="badge badge-green">{searchResults.length} found</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                      {searchResults.map((result, idx) => (
                        <div key={idx} className="file-row" style={{ justifyContent: 'space-between' }}>
                          <div style={{ flex: 1, minWidth: 0, paddingRight: '1rem' }}>
                            <div className="file-name">{result.title}</div>
                            <div className="file-path-text">{result.url}</div>
                          </div>
                          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexShrink: 0 }}>
                            <span className="badge badge-purple">{result.host}</span>
                            <button className="btn btn-success btn-sm" onClick={() => handleGetDownloadOptions(result.url)}>⬇ Get Links</button>
                            {(result.url.includes('youtube.com') || result.url.includes('youtu.be') || result.url.match(/\.(mp4|webm|mkv|avi)/i)) && (
                              <button className="btn btn-primary btn-sm" onClick={() => setActivePlayFile(result.url)}>▶ Watch</button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {!searchLoading && searchResults.length === 0 && searchQuery && (
                  <p style={{ color: 'var(--muted)', fontSize: '0.85rem', marginTop: '1rem' }}>No results found. Try a simpler title.</p>
                )}
              </div>

              {/* Phase 2 Advanced Filter Bar & Presets */}
              <AdvancedFilterBar
                tabId="discovery"
                items={releases}
                filteredCount={filteredMovies.length}
                filters={getTabAdvFilters('discovery')}
                onChange={(next) => setTabAdvFilters('discovery', next)}
                apiBase={API}
                onToast={showToast}
              />

              {/* ═══════════════════════════════════════
                  PREMIUM FILTER PANEL
              ═══════════════════════════════════════ */}
              {(() => {
                const hasActiveFilters = !!(filterText || filterMonth || filterStudio || filterCollection || filterLetter || filterSource || filterQuality || filterWatchlistOnly || filterDubbedOnly || filterSort !== 'newest');
                const resetAll = () => { setFilterText(''); setFilterMonth(''); setFilterStudio(''); setFilterCollection(''); setFilterLetter(''); setFilterSource(''); setFilterSort('newest'); setFilterQuality(''); setFilterWatchlistOnly(false); setFilterDubbedOnly(false); };
                return (
                  <div className="filter-panel-card">
                    {/* ── Header ── */}
                    <div className="filter-panel-header">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                        <span className="filter-panel-icon">⚙</span>
                        <span className="filter-panel-title">Filters &amp; Sort</span>
                        {hasActiveFilters && (
                          <span className="filter-active-dot" title="Filters are active" />
                        )}
                        <span className="filter-count-badge">{filteredMovies.length} / {releases.length}</span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        {hasActiveFilters && (
                          <button className="filter-cancel-btn" onClick={resetAll}>
                            ✕ Cancel Filters
                          </button>
                        )}
                        <button className="filter-toggle-btn" onClick={() => setShowFilters(p => !p)}>
                          {showFilters ? '▲ Hide' : '▼ Expand'}
                        </button>
                      </div>
                    </div>

                    {/* ── Active filter tags row ── */}
                    {hasActiveFilters && (
                      <div className="filter-tags-row">
                        {filterSource && (
                          <span className="filter-tag" data-color="purple">
                            🌐 {filterSource}
                            <button onClick={() => setFilterSource('')}>✕</button>
                          </span>
                        )}
                        {filterSort !== 'newest' && (
                          <span className="filter-tag" data-color="cyan">
                            ↕ {filterSort === 'oldest' ? 'Oldest' : filterSort === 'az' ? 'A→Z' : 'Z→A'}
                            <button onClick={() => setFilterSort('newest')}>✕</button>
                          </span>
                        )}
                        {filterCollection && (
                          <span className="filter-tag" data-color="pink">
                            📽 {filterCollection === 'sequel' ? 'Sequels' : 'Major Studios'}
                            <button onClick={() => setFilterCollection('')}>✕</button>
                          </span>
                        )}
                        {filterLetter && (
                          <span className="filter-tag" data-color="amber">
                            🔤 Starts with "{filterLetter}"
                            <button onClick={() => setFilterLetter('')}>✕</button>
                          </span>
                        )}
                        {filterText && (
                          <span className="filter-tag" data-color="green">
                            🔍 "{filterText}"
                            <button onClick={() => setFilterText('')}>✕</button>
                          </span>
                        )}
                        {filterMonth && (
                          <span className="filter-tag" data-color="blue">
                            📅 {filterMonth}
                            <button onClick={() => setFilterMonth('')}>✕</button>
                          </span>
                        )}
                        {filterQuality && (
                          <span className="filter-tag" data-color="cyan">
                            📺 {filterQuality}
                            <button onClick={() => setFilterQuality('')}>✕</button>
                          </span>
                        )}
                      </div>
                    )}

                    {showFilters && (
                      <div className="filter-body">

                        {/* ── Search bar ── */}
                        <div className="filter-search-wrap">
                          <span className="filter-search-icon">🔍</span>
                          <input
                            type="text"
                            value={filterText}
                            onChange={e => setFilterText(e.target.value)}
                            placeholder="Search by title, cast, director…"
                            className="filter-search-input"
                          />
                          {filterText && (
                            <button className="filter-search-clear" onClick={() => setFilterText('')}>✕</button>
                          )}
                        </div>

                        {/* ── Sort pills ── */}
                        <div className="filter-section">
                          <div className="filter-section-label">↕ Sort Order</div>
                          <div className="filter-pill-row">
                            {[['newest','🆕 Newest'], ['oldest','🕰 Oldest'], ['az','🔤 A → Z'], ['za','🔠 Z → A']].map(([val, label]) => (
                              <button key={val}
                                className={`filter-pill ${filterSort === val ? 'active-cyan' : ''}`}
                                onClick={() => setFilterSort(val)}>
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* ── Source filter ── */}
                        <div className="filter-section">
                          <div className="filter-section-label">🌐 Source Site</div>
                          <div className="filter-pill-row">
                            {[
                              ['', '⊘ All Sources', '', ''],
                              ['Isaimini', '🟣 Isaimini18', '#7c6af7', 'purple'],
                              ['IsaiDub',  '🟡 IsaiDub',   '#f59e0b', 'amber'],
                              ['MoviesDada','🟢 MoviesDada','#10b981', 'green'],
                            ].map(([val, label, color, cls]) => (
                              <button key={val}
                                className={`filter-pill ${filterSource === val ? (cls ? `active-${cls}` : 'active-default') : ''}`}
                                style={filterSource === val && color ? { '--pill-glow': color } : {}}
                                onClick={() => setFilterSource(val)}>
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* ── Collection filter ── */}
                        <div className="filter-section">
                          <div className="filter-section-label">📽 Collection</div>
                          <div className="filter-pill-row">
                            {[
                              ['', '⊘ All'],
                              ['sequel', '🔁 Sequels & Franchises'],
                              ['major',  '⭐ Major Studios'],
                            ].map(([val, label]) => (
                              <button key={val}
                                className={`filter-pill ${filterCollection === val ? 'active-pink' : ''}`}
                                onClick={() => setFilterCollection(val)}>
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* ── Quality filter ── */}
                        <div className="filter-section">
                          <div className="filter-section-label">📺 Quality</div>
                          <div className="filter-pill-row">
                            {[
                              ['', '⊘ All'],
                              ['HD',     '🔷 HD (720p/1080p)'],
                              ['4K',     '✨ 4K / UHD'],
                              ['WebRip', '🌐 WebRip / WEB-DL'],
                              ['CAM',    '📹 CAM / TS'],
                            ].map(([val, label]) => (
                              <button key={val}
                                className={`filter-pill ${filterQuality === val ? (val === '' ? 'active-default' : 'active-cyan') : ''}`}
                                onClick={() => setFilterQuality(val)}>
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* ── Month filter ── */}
                        <div className="filter-section">
                          <div className="filter-section-label">📅 Release Month</div>
                          <div className="filter-pill-row" style={{ flexWrap: 'wrap' }}>
                            <button className={`filter-pill ${!filterMonth ? 'active-default' : ''}`} onClick={() => setFilterMonth('')}>⊘ All</button>
                            {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m, i) => {
                              const full = ['January','February','March','April','May','June','July','August','September','October','November','December'][i];
                              return (
                                <button key={m}
                                  className={`filter-pill ${filterMonth === full ? 'active-blue' : ''}`}
                                  onClick={() => setFilterMonth(filterMonth === full ? '' : full)}>
                                  {m}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* ── Advanced Options & Quick Toggles ── */}
                        <div className="filter-section">
                          <div className="filter-section-label">⚡ Smart Options &amp; Quick Tags</div>
                          <div className="filter-pill-row" style={{ flexWrap: 'wrap' }}>
                            <button
                              className={`filter-pill ${filterWatchlistOnly ? 'active-amber' : ''}`}
                              onClick={() => setFilterWatchlistOnly(v => !v)}
                            >
                              ⭐ Watchlist Only
                            </button>
                            <button
                              className={`filter-pill ${filterDubbedOnly ? 'active-purple' : ''}`}
                              onClick={() => setFilterDubbedOnly(v => !v)}
                            >
                              🗣 Dubbed / Multi-Audio
                            </button>
                            <button
                              className={`filter-pill ${showSpotlight ? 'active-cyan' : ''}`}
                              onClick={() => setShowSpotlight(v => !v)}
                            >
                              ✨ Spotlight Hero
                            </button>
                            {['Action', 'Thriller', 'Comedy', 'Horror', 'Sci-Fi', 'Romance'].map(kw => (
                              <button
                                key={kw}
                                className={`filter-pill ${filterText.toLowerCase() === kw.toLowerCase() ? 'active-green' : ''}`}
                                onClick={() => setFilterText(prev => prev.toLowerCase() === kw.toLowerCase() ? '' : kw)}
                              >
                                #{kw}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* ── Alphabet keyboard ── */}
                        <div className="filter-section">
                          <div className="filter-section-label">🔤 First Letter</div>
                          <div className="filter-alpha-grid">
                            <button className={`alpha-key ${filterLetter === '' ? 'active' : ''}`} onClick={() => setFilterLetter('')}>All</button>
                            {['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z','#'].map(c => (
                              <button key={c} className={`alpha-key ${filterLetter === c ? 'active' : ''}`} onClick={() => setFilterLetter(filterLetter === c ? '' : c)}>{c}</button>
                            ))}
                          </div>
                        </div>

                        {/* ── Big Cancel button at bottom ── */}
                        {hasActiveFilters && (
                          <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }}>
                            <button className="filter-cancel-full" onClick={resetAll}>
                              ✕ &nbsp;Cancel All Filters &amp; Reset
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* ── Featured Spotlight Banner (Rotating) ── */}
              {!releasesLoading && showSpotlight && filteredMovies.length > 0 && (() => {
                const spotPool = filteredMovies.slice(0, 5);
                const activeSpotIdx = spotlightIdx % spotPool.length;
                const spot = spotPool[activeSpotIdx];
                return (
                  <div className="cv-hero-rotator" style={{
                    marginBottom: '1.25rem', padding: '1.25rem', display: 'flex', gap: '1.25rem', alignItems: 'center', flexWrap: 'wrap',
                  }}>
                    {spot.posterUrl && (
                      <div className="cv-hero-bg" style={{ backgroundImage: `url(${spot.posterUrl})` }} />
                    )}
                    <div style={{ width: 92, height: 132, borderRadius: 12, overflow: 'hidden', flexShrink: 0, background: 'var(--surface3)', border: '1px solid rgba(255,255,255,0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2.2rem', zIndex: 1 }}>
                      {spot.posterUrl ? <img src={spot.posterUrl} alt={spot.cleanTitle || spot.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '🎬'}
                    </div>
                    <div style={{ flex: 1, minWidth: 220, zIndex: 1 }}>
                      <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', marginBottom: '0.35rem', flexWrap: 'wrap' }}>
                        <span className="badge badge-purple">✨ Featured Spotlight ({activeSpotIdx + 1}/{spotPool.length})</span>
                        <span className="badge badge-cyan">{spot.year || 'Catalog'}</span>
                        {spot.industry && <span className="badge badge-green">{spot.industry}</span>}
                        <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.25rem' }}>
                          {spotPool.map((_, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setSpotlightIdx(idx)}
                              style={{
                                width: idx === activeSpotIdx ? 18 : 7, height: 7, borderRadius: 999, border: 'none', cursor: 'pointer',
                                background: idx === activeSpotIdx ? 'var(--accent)' : 'rgba(255,255,255,0.25)', transition: 'all 0.2s',
                              }}
                              title={`Spotlight #${idx + 1}`}
                            />
                          ))}
                        </div>
                      </div>
                      <div style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.25rem', fontWeight: 800, marginBottom: '0.3rem' }}>
                        {spot.cleanTitle || spot.title}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text2)', marginBottom: '0.8rem' }}>
                        {spot.studio || 'CineVault Catalog'} · {spot.cast || 'Instant Stream & Multi-Quality Download'}
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <button className="btn btn-primary btn-sm" onClick={() => setActiveDetailMovie(spot)}>🎬 Open Details</button>
                        {spot.downloadUrl && (
                          <button className="btn btn-success btn-sm" onClick={() => handleGetDownloadOptions(spot.downloadUrl)}>⬇ Get Links</button>
                        )}
                        {spot.downloadUrl && (
                          <button className="btn btn-ghost btn-sm" onClick={() => { enqueueDownloadUrl(spot.downloadUrl, spot.cleanTitle || spot.title); showToast(`Queued "${spot.cleanTitle || spot.title}"`, 'success'); }}>➕ Queue</button>
                        )}
                        <button className="btn btn-ghost btn-sm" onClick={() => handleWatchTrailer(spot.cleanTitle || spot.title)}>▶ Trailer</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => {
                          const pick = filteredMovies[Math.floor(Math.random() * filteredMovies.length)];
                          if (pick) setActiveDetailMovie(pick);
                        }}>🎲 Surprise Me</button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* ── Trending Now Row ── */}
              {!releasesLoading && releases.length > 0 && (
                <div className="trending-section">
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:'0.6rem' }}>
                    <div className="trending-label">🔥 Trending Now</div>
                    <button
                      style={{ fontSize:'0.68rem', fontWeight:700, color:'var(--muted)', background:'none', border:'none', cursor:'pointer', fontFamily:'inherit', padding:'0.2rem 0.5rem' }}
                      onClick={() => setShowTrending(p => !p)}>
                      {showTrending ? '▲ Hide' : '▼ Show'}
                    </button>
                  </div>
                  {showTrending && (
                    <div className="trending-scroll">
                      {releases.slice(0, 10).map((movie, idx) => (
                        <div key={idx} className="trending-card"
                          title={movie.cleanTitle || movie.title}
                          onClick={() => setActiveDetailMovie(movie)}>
                          {movie.posterUrl ? (
                            <img
                              src={movie.posterUrl}
                              alt={movie.cleanTitle || movie.title}
                              className="trending-card-poster"
                              onError={e => { e.target.style.display='none'; }}
                            />
                          ) : (
                            <div className="trending-card-poster" style={{ background:'var(--surface3)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:'2rem' }}>🎬</div>
                          )}
                          <div className="trending-card-overlay" />
                          <div className="trending-card-info">
                            <div className="trending-card-rank">#{idx + 1}</div>
                            <div className="trending-card-title">{movie.cleanTitle || movie.title}</div>
                            <div className="trending-card-meta">{movie.year} · {movie.industry || 'Cinema'}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ── Stats Bar & View Options ── */}
              {!releasesLoading && releases.length > 0 && (
                <div className="grid-stats-bar" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div className="grid-stat-item">
                    🎬 <span className="grid-stat-val">{filteredMovies.length}</span> movies
                  </div>
                  <div className="grid-stat-divider" />
                  <div className="grid-stat-item">
                    📅 <span className="grid-stat-val">{ALL_INDUSTRIES_FLAT.find(i => i.id === releasesLanguage)?.hasYears === false ? 'Full Catalog' : releasesYears.join(', ')}</span>
                  </div>
                  {filterSource && <><div className="grid-stat-divider" /><div className="grid-stat-item">🌐 <span className="grid-stat-val">{filterSource}</span></div></>}
                  {filterQuality && <><div className="grid-stat-divider" /><div className="grid-stat-item">📺 <span className="grid-stat-val">{filterQuality}</span></div></>}
                  <div style={{ flex: 1 }} />
                  {/* Advanced action buttons */}
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        const pick = filteredMovies[Math.floor(Math.random() * filteredMovies.length)];
                        if (pick) setActiveDetailMovie(pick);
                      }}
                      title="Pick a random movie from current results"
                    >🎲 Random</button>
                    <button
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        visibleMovies.slice(0, 5).forEach(m => { if (m.downloadUrl) enqueueDownloadUrl(m.downloadUrl, m.cleanTitle || m.title); });
                        setTab('downloader');
                      }}
                      title="Add top 5 visible movies to Batch Download Queue"
                    >➕ Queue Top 5</button>
                    <button
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        const blob = new Blob([JSON.stringify(filteredMovies, null, 2)], { type: 'application/json' });
                        const a = document.createElement('a');
                        a.href = URL.createObjectURL(blob);
                        a.download = `cinevault-${releasesLanguage}.json`;
                        a.click();
                      }}
                      title="Export filtered list as JSON"
                    >📥 Export</button>
                    <div className="grid-stat-divider" />
                    {[['grid', '⊞ Grid'], ['compact', '▦ Compact'], ['list', '☰ List']].map(([mode, lbl]) => (
                      <button
                        key={mode}
                        onClick={() => setDiscoveryView(mode)}
                        style={{
                          fontSize: '0.68rem', fontWeight: 700, padding: '0.24rem 0.6rem', borderRadius: 8,
                          border: `1px solid ${discoveryView === mode ? 'var(--cyan)' : 'rgba(255,255,255,0.1)'}`,
                          background: discoveryView === mode ? 'rgba(34,211,238,0.16)' : 'transparent',
                          color: discoveryView === mode ? 'var(--cyan)' : 'var(--muted)', cursor: 'pointer', fontFamily: 'inherit',
                        }}
                      >{lbl}</button>
                    ))}
                  </div>
                </div>
              )}

              {/* ── Movie Grid / Skeleton / Empty ── */}
              {releasesLoading ? (
                <div className="movie-grid">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="skeleton-card">
                      <div className="skeleton-poster" />
                      <div className="skeleton-info">
                        <div className="skeleton-line" />
                        <div className="skeleton-line short" />
                        <div className="skeleton-line shorter" />
                      </div>
                      <div className="skeleton-actions">
                        <div className="skeleton-btn" />
                        <div className="skeleton-btn" style={{ flex: '0 0 36px' }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredMovies.length === 0 ? (
                <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
                  <div style={{ fontSize: '3rem', opacity: 0.3, marginBottom: '0.75rem' }}>🎬</div>
                  <div style={{ color: 'var(--muted)', marginBottom: '1rem' }}>
                    {releases.length === 0 ? 'Select a category above to load movies.' : 'No movies match your current filters.'}
                  </div>
                  {releases.length > 0 && (
                    <button className="filter-cancel-full" style={{ maxWidth: 280, margin: '0 auto' }}
                      onClick={() => { setFilterText(''); setFilterMonth(''); setFilterStudio(''); setFilterCollection(''); setFilterLetter(''); setFilterSource(''); setFilterSort('newest'); setFilterQuality(''); }}>
                      ✕ &nbsp;Cancel All Filters
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Stale indicator while deferred text catches up */}
                  {filterText !== deferredFilterText && (
                    <div style={{ textAlign:'center', padding:'0.5rem', fontSize:'0.75rem', color:'var(--muted)', opacity:0.7 }}>
                      ⟳ Filtering…
                    </div>
                  )}
                  {discoveryView === 'list' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', opacity: filterText !== deferredFilterText ? 0.6 : 1, transition: 'opacity 0.2s' }}>
                      {visibleMovies.map((movie) => (
                        <div
                          key={movie.id || movie.downloadUrl || movie.wikiUrl || `${movie.title}-${movie.year || 'na'}`}
                          className="file-row"
                          style={{ justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', gap: '0.85rem' }}
                          onClick={() => setActiveDetailMovie(movie)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flex: 1, minWidth: 0 }}>
                            <div style={{ width: 42, height: 58, borderRadius: 8, overflow: 'hidden', flexShrink: 0, background: 'var(--surface3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              {movie.posterUrl ? <img src={movie.posterUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '🎬'}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div className="file-name" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{movie.cleanTitle || movie.title}</div>
                              <div className="file-path-text">{movie.year || 'Classic'} · {movie.industry || 'Cinema'} · {movie.studio || 'Catalog'}</div>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '0.4rem', flexShrink: 0 }} onClick={e => e.stopPropagation()}>
                            {movie.downloadUrl && <button className="btn btn-success btn-xs" onClick={() => handleGetDownloadOptions(movie.downloadUrl)}>⬇ Get</button>}
                            {movie.downloadUrl && <button className="btn btn-ghost btn-xs" onClick={() => enqueueDownloadUrl(movie.downloadUrl, movie.cleanTitle || movie.title)}>➕ Queue</button>}
                            <button className="btn btn-ghost btn-xs" onClick={() => handleWatchTrailer(movie.cleanTitle || movie.title)}>▶ Trailer</button>
                            <button className="btn btn-ghost btn-xs" onClick={() => toggleWatchlist(movie)}>⭐</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div
                      className="movie-grid"
                      style={{
                        opacity: filterText !== deferredFilterText ? 0.6 : 1,
                        transition: 'opacity 0.2s',
                        gridTemplateColumns: discoveryView === 'compact' ? 'repeat(auto-fill, minmax(145px, 1fr))' : undefined,
                        gap: discoveryView === 'compact' ? '0.75rem' : undefined,
                      }}
                    >
                      {visibleMovies.map((movie) => {
                        const mKey = getMovieKey(movie);
                        const cleanLower = (movie.cleanTitle || movie.title || '').toLowerCase();
                        const isInWl = watchlist.some(w => w.movie_key === mKey || (w.title || '').toLowerCase() === cleanLower);
                        const isDl = Boolean(cleanLower && flattenFiles(files).some(f => f.type === 'file' && f.name.toLowerCase().includes(cleanLower.slice(0, 12))));
                        return (
                          <MovieCard
                            key={mKey}
                            movie={movie}
                            year={movie.year || releasesYears.join(',')}
                            onClickCard={setActiveDetailMovie}
                            isDownloaded={isDl}
                            isInWatchlist={isInWl}
                            isWatched={Boolean(watchedMap[mKey])}
                            onQuickGet={(m) => handleGetDownloadOptions(m.downloadUrl)}
                            onQuickQueue={(m) => { enqueueDownloadUrl(m.downloadUrl, m.cleanTitle || m.title); showToast(`Queued "${m.cleanTitle || m.title}"`, 'success'); }}
                            onQuickTrailer={(m) => handleWatchTrailer(m.cleanTitle || m.title)}
                            onQuickWatchlist={(m) => { toggleWatchlist(m); showToast(isInWl ? `Removed "${m.cleanTitle || m.title}" from Watchlist` : `Saved "${m.cleanTitle || m.title}" to Watchlist`, 'info'); }}
                            onToggleWatched={toggleWatchedMovie}
                          />
                        );
                      })}
                    </div>
                  )}
                  {hasMoreMovies && (
                    <div style={{ textAlign: 'center', marginTop: '1.5rem' }}>
                      <button
                        className="btn btn-ghost"
                        style={{ padding: '0.65rem 2.5rem', borderRadius: 999, fontSize: '0.85rem', fontWeight: 700, border: '1px solid var(--border)' }}
                        onClick={() => setMoviePageSize(p => p + 48)}>
                        ↓ Load More ({filteredMovies.length - visibleMovies.length} remaining)
                      </button>
                    </div>
                  )}
                </>
              )}

            </>
          )}
          {/* ── Trailer Modal ── */}
          <TrailerModal data={trailerModal} onClose={() => setTrailerModal(null)} />
          {/* ── Movie Details Modal ── */}
          <MovieDetailsModal
            movie={activeDetailMovie}
            onClose={() => setActiveDetailMovie(null)}
            onFindDownloads={(title, downloadUrl) => {
              if (downloadUrl) {
                handleGetDownloadOptions(downloadUrl);
              } else {
                setSearchQuery(title);
                handleMovieSearch(title);
              }
            }}
            onTrailer={handleWatchTrailer}
            trailerLoading={trailerLoading}
            setTab={setTab}
            startDownloadRequest={startDownloadRequest}
          />


          {/* ════════════════════════════════
              STUDIO
          ════════════════════════════════ */}
          {tab === 'studio' && (
            <>
              {/* File selector */}
              <div className="card">
                <div className="card-title">🎯 Target File</div>
                <div className="form-row">
                  <div className="form-group">
                    <label>File Path</label>
                    <input type="text" value={studioFile} onChange={e => setStudioFile(e.target.value)} placeholder="D:\Movies\mymovie.mp4 or pick from Library" />
                  </div>
                  <button className="btn btn-primary" onClick={loadMetadata} style={{ height: 42, alignSelf: 'flex-end' }}>🔍 Probe Info</button>
                  <button className="btn btn-ghost" onClick={() => setTab('library')} style={{ height: 42, alignSelf: 'flex-end' }}>📂 Browse</button>
                </div>

                {studioFile && (
                  <div className="studio-preview" style={{ marginTop: '1rem' }}>
                    <video id="studio-player" controls style={{ width: '100%', borderRadius: 10, marginBottom: '0.75rem', background: '#000', maxHeight: '45vh' }}>
                      <source src={`${API}/stream/${encodeURIComponent(pathNormalize(studioFile))}`} type="video/mp4" />
                    </video>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => setTrimStart(Math.floor(document.getElementById('studio-player')?.currentTime || 0))}>⏮ Set Trim Start ({fmtTime(trimStart)})</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setTrimEnd(Math.floor(document.getElementById('studio-player')?.currentTime || 30))}>⏭ Set Trim End ({fmtTime(trimEnd)})</button>
                    </div>
                  </div>
                )}

                {metadata && (() => {
                  const vs = metadata.streams?.find(s => s.codec_type === 'video');
                  const as_ = metadata.streams?.find(s => s.codec_type === 'audio');
                  return (
                    <div style={{ marginTop: '1rem' }}>
                      <div className="divider" />
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                        <span className="badge badge-purple">⏱ {fmtTime(Math.floor(metadata.format?.duration || 0))}</span>
                        {vs && <span className="badge badge-green">📺 {vs.width}×{vs.height} · {vs.codec_name?.toUpperCase()}</span>}
                        {as_ && <span className="badge badge-yellow">🎵 {as_.codec_name?.toUpperCase()} · {as_.sample_rate}Hz</span>}
                        <span className="badge badge-cyan">💾 {fmtSize(metadata.format?.size)}</span>
                        {metadata.format?.bit_rate && <span className="badge badge-pink">📡 {Math.round(metadata.format.bit_rate / 1000)} kbps</span>}
                      </div>
                      <table className="meta-table">
                        <tbody>
                          {metadata.format?.filename && <tr><td>Filename</td><td>{metadata.format.filename.split(/[\/\\]/).pop()}</td></tr>}
                          {vs && <><tr><td>Resolution</td><td>{vs.width}×{vs.height}</td></tr><tr><td>Video Codec</td><td>{vs.codec_name} ({vs.profile})</td></tr><tr><td>Frame Rate</td><td>{vs.r_frame_rate}</td></tr></>}
                          {as_ && <><tr><td>Audio Codec</td><td>{as_.codec_name}</td></tr><tr><td>Sample Rate</td><td>{as_.sample_rate} Hz</td></tr><tr><td>Channels</td><td>{as_.channels}</td></tr></>}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>

              {/* Tools Grid */}
              <div className="tools-grid">
                {[
                  {
                    icon: '✂', color: 'purple', name: 'Trim / Cut', desc: 'Extract a segment from the video',
                    content: (
                      <>
                        <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                          <label>Start (seconds)</label>
                          <input type="number" value={trimStart} onChange={e => setTrimStart(+e.target.value)} min={0} />
                        </div>
                        <div className="form-group" style={{ marginBottom: '1rem' }}>
                          <label>End (seconds)</label>
                          <input type="number" value={trimEnd} onChange={e => setTrimEnd(+e.target.value)} min={0} />
                        </div>
                        <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => studioAction('api/editor/trim', { startSec: trimStart, endSec: trimEnd })}>✂ Trim Video</button>
                      </>
                    ),
                  },
                  {
                    icon: '🎵', color: 'green', name: 'Extract Audio', desc: 'Save audio as high-quality MP3',
                    content: (
                      <>
                        <div className="form-group" style={{ marginBottom: '1rem' }}>
                          <label>Bitrate</label>
                          <select value={audioBitrate} onChange={e => setAudioBitrate(e.target.value)}>
                            <option>128k</option><option>192k</option><option>256k</option><option>320k</option>
                          </select>
                        </div>
                        <button className="btn btn-success" style={{ width: '100%' }} onClick={() => studioAction('api/editor/convert', { bitrate: audioBitrate })}>🎵 Extract MP3</button>
                      </>
                    ),
                  },
                  {
                    icon: '⚡', color: 'yellow', name: 'Speed Control', desc: 'Speed up or slow down playback',
                    content: (
                      <>
                        <div className="form-group" style={{ marginBottom: '1rem' }}>
                          <label>Speed Multiplier</label>
                          <select value={speed} onChange={e => setSpeed(e.target.value)}>
                            <option value="0.5">0.5× — Half Speed</option>
                            <option value="0.75">0.75× — Slow</option>
                            <option value="1.25">1.25× — Fast</option>
                            <option value="1.5">1.5× — Faster</option>
                            <option value="2.0">2.0× — Double Speed</option>
                          </select>
                        </div>
                        <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => studioAction('api/editor/speed', { speed: parseFloat(speed) })}>⚡ Apply Speed</button>
                      </>
                    ),
                  },
                  {
                    icon: '🔇', color: 'red', name: 'Mute Audio', desc: 'Remove all audio tracks',
                    content: (
                      <>
                        <p style={{ color: 'var(--text2)', fontSize: '0.8rem', marginBottom: '1rem', lineHeight: 1.5 }}>Creates a silent copy preserving original video quality and resolution.</p>
                        <button className="btn btn-danger" style={{ width: '100%' }} onClick={() => studioAction('api/editor/mute')}>🔇 Mute Video</button>
                      </>
                    ),
                  },
                  {
                    icon: '🔄', color: 'cyan', name: 'Format Convert', desc: 'Change output container format',
                    content: (
                      <>
                        <div className="form-group" style={{ marginBottom: '1rem' }}>
                          <label>Target Format</label>
                          <select value={targetFormat} onChange={e => setTargetFormat(e.target.value)}>
                            <option value="mp4">MP4</option>
                            <option value="mkv">MKV</option>
                            <option value="avi">AVI</option>
                            <option value="webm">WebM</option>
                            <option value="mp3">MP3 (audio only)</option>
                            <option value="gif">GIF (animated)</option>
                          </select>
                        </div>
                        <button className="btn btn-cyan" style={{ width: '100%' }} onClick={() => studioAction('api/editor/format', { targetFormat })}>🔄 Convert</button>
                      </>
                    ),
                  },
                  {
                    icon: '🔁', color: 'pink', name: 'Reverse Video', desc: 'Play the video backwards',
                    content: (
                      <>
                        <p style={{ color: 'var(--text2)', fontSize: '0.8rem', marginBottom: '1rem', lineHeight: 1.5 }}>Reverses both video frames and audio track. Best on short clips.</p>
                        <button className="btn btn-ghost" style={{ width: '100%', borderColor: 'var(--pink)', color: 'var(--pink)' }} onClick={() => studioAction('api/editor/reverse')}>🔁 Reverse</button>
                      </>
                    ),
                  },
                  {
                    icon: '🖼', color: 'green', name: 'Extract Frame', desc: 'Capture a JPG screenshot',
                    content: (
                      <>
                        <div className="form-group" style={{ marginBottom: '1rem' }}>
                          <label>At Second</label>
                          <input type="number" value={thumbSec} onChange={e => setThumbSec(+e.target.value)} min={0} />
                        </div>
                        <button className="btn btn-success" style={{ width: '100%' }} onClick={() => studioAction('api/editor/thumbnail', { atSec: thumbSec })}>🖼 Extract Frame</button>
                      </>
                    ),
                  },
                ].map(tool => (
                  <div key={tool.name} className="tool-card">
                    <div className="tool-header">
                      <div className={`tool-icon ${tool.color}`}>{tool.icon}</div>
                      <div>
                        <div className="tool-name">{tool.name}</div>
                        <div className="tool-desc">{tool.desc}</div>
                      </div>
                    </div>
                    {tool.content}
                  </div>
                ))}
              </div>

              {/* Phase 3H: Merge Videos & Extra FFmpeg Studio Tools */}
              <StudioAdvancedPanel
                apiBase={API}
                studioFile={studioFile}
                allFiles={flattenFiles(files)}
                studioAction={studioAction}
                onToast={showToast}
              />

              {/* Studio log */}
              <div className="card" style={{ marginTop: '1.5rem' }}>
                <div className="card-header">
                  <div className="card-title" style={{ marginBottom: 0 }}>📋 Processing Log</div>
                  <button className="btn btn-ghost btn-sm" onClick={() => setLogs([])}>Clear</button>
                </div>
                <div className="progress-log" ref={logsRef}>
                  {logs.length === 0
                    ? <span style={{ color: 'var(--muted)' }}>Processing output will appear here…</span>
                    : logs.slice(-50).map((l, i) => (
                        <div key={i} className={`log-line ${l.type || ''}`}>
                          <span className="log-time">{l.time || ''}</span>
                          <span>{l.text}</span>
                        </div>
                      ))
                  }
                </div>
              </div>
            </>
          )}

          {/* ════════════════════════════════
              ACTIVITY LOG
          ════════════════════════════════ */}
          {tab === 'logs' && (
            <>
              {/* Log stats */}
              <div className="log-stats">
                {[
                  { label: 'Total Entries', val: logs.length, color: 'var(--accent2)' },
                  { label: 'Errors', val: errorCount, color: 'var(--red)' },
                  { label: 'Completed', val: doneCount, color: 'var(--green)' },
                  { label: 'Warnings', val: logs.filter(l => l.type?.includes('selection')).length, color: 'var(--yellow)' },
                ].map(s => (
                  <div key={s.label} className="log-stat">
                    <div className="log-stat-val" style={{ color: s.color }}>{s.val}</div>
                    <div className="log-stat-label">{s.label}</div>
                  </div>
                ))}
              </div>

              <div className="card">
                <div className="card-header">
                  <div className="card-title" style={{ marginBottom: 0 }}>📋 Full Activity Log</div>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => setLogs([])}>🗑 Clear</button>
                  </div>
                </div>
                <div className="progress-log" style={{ maxHeight: '65vh' }} ref={logsRef}>
                  {logs.length === 0
                    ? <span style={{ color: 'var(--muted)' }}>No activity logged yet. Start a download or use Studio tools.</span>
                    : logs.map((l, i) => (
                        <div key={i} className={`log-line ${l.type || ''}`}>
                          <span className="log-time">{l.time || String(i + 1).padStart(3, '0')}</span>
                          <span>{l.text}</span>
                        </div>
                      ))
                  }
                </div>
              </div>
            </>
          )}

          {/* ════════════════════════════════
              WORLDWIDE & ANIME (MULTI-LANGUAGE)
          ════════════════════════════════ */}
          {tab === 'worldwide' && (
            <div className="m3-card">
              <div className="card-header">
                <div>
                  <div className="card-title" style={{ marginBottom: 0 }}>🌍 Worldwide Movies, Web Series & Anime</div>
                  <div className="card-subtitle">Auto-search Archive.org, YTS Worldwide, and Regional Auto-Healed Sources in multiple languages</div>
                </div>
                <span className="badge badge-cyan">{worldwideResults.length} / {worldwideTotal.toLocaleString()}+ catalog</span>
              </div>

              <form onSubmit={runWorldwideSearch} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <input
                  type="text"
                  value={worldwideQuery}
                  onChange={e => setWorldwideQuery(e.target.value)}
                  placeholder="Search worldwide movies, web series, anime..."
                  style={{ flex: 1, minWidth: 220, padding: '0.7rem 1rem', borderRadius: 12, border: '1px solid var(--border2)', background: 'var(--surface2)', color: 'var(--text)' }}
                />
                <select value={worldwideType} onChange={e => setWorldwideType(e.target.value)} style={{ padding: '0.7rem 0.9rem', borderRadius: 12, border: '1px solid var(--border2)', background: 'var(--surface2)', color: 'var(--text)' }}>
                  <option value="all">🎬 All Types</option>
                  <option value="movie">🎞 Movies</option>
                  <option value="series">📺 Web Series</option>
                  <option value="anime">🐉 Anime</option>
                </select>
                <select value={worldwideLang} onChange={e => setWorldwideLang(e.target.value)} style={{ padding: '0.7rem 0.9rem', borderRadius: 12, border: '1px solid var(--border2)', background: 'var(--surface2)', color: 'var(--text)' }}>
                  <option value="all">🌐 All Languages</option>
                  <option value="ta">Tamil (தமிழ்)</option>
                  <option value="en">English</option>
                  <option value="hi">Hindi (हिन्दी)</option>
                  <option value="te">Telugu (తెలుగు)</option>
                  <option value="ml">Malayalam (മലയാളം)</option>
                  <option value="kn">Kannada (ಕನ್ನಡ)</option>
                  <option value="ja">Japanese (日本語)</option>
                  <option value="ko">Korean (한국어)</option>
                  <option value="zh">Chinese (中文)</option>
                </select>
                <select value={worldwideYear} onChange={e => setWorldwideYear(e.target.value)} style={{ padding: '0.7rem 0.9rem', borderRadius: 12, border: '1px solid var(--border2)', background: 'var(--surface2)', color: 'var(--text)' }}>
                  <option value="all">📅 All Years</option>
                  {getDynamicYearRange(2015, false).map(yr => (
                    <option key={yr} value={yr}>{yr}</option>
                  ))}
                </select>
                <button type="submit" className="btn btn-primary" disabled={worldwideLoading}>
                  {worldwideLoading ? '⟳ Searching…' : '🔍 Search Worldwide'}
                </button>
              </form>

              {/* Phase 2 Advanced Filter Bar for Worldwide & Anime */}
              <AdvancedFilterBar
                tabId="worldwide"
                items={worldwideResults}
                filteredCount={applyAdvancedFilters(worldwideResults, getTabAdvFilters('worldwide'), { getKey: getMovieKey, watchedMap, watchProgressMap, userMetaMap }).length}
                filters={getTabAdvFilters('worldwide')}
                onChange={(next) => setTabAdvFilters('worldwide', next)}
                apiBase={API}
                onToast={showToast}
              />

              <div className="movie-grid">
                {applyAdvancedFilters(worldwideResults, getTabAdvFilters('worldwide'), { getKey: getMovieKey, watchedMap, watchProgressMap, userMetaMap }).map((item) => {
                  const typeLabel = item.mediaType === 'anime' ? '🐉 Anime' : item.mediaType === 'series' ? '📺 Web Series' : '🎬 Movie';
                  return (
                    <div key={item.id} className="movie-card" style={{ cursor: 'pointer' }} onClick={() => { trackActivity(item, 'view'); setActiveDetailMovie(item); }}>
                      <div className="movie-poster" style={{ background: 'linear-gradient(155deg, #1b1738 0%, #090913 100%)', aspectRatio: '2/3', position: 'relative', overflow: 'hidden' }}>
                        <PosterWithBackups candidates={item.posterUrl || item.poster ? [item.posterUrl || item.poster] : []} title={item.cleanTitle || item.title} hue={255} hue2={300} isVisible={true} industry={item.industry || 'Hollywood'} year={item.year} hideInnerHeader={true} />
                        <div className="poster-overlay" />
                        <div className="poster-top-row">
                          <span className="poster-badge" style={{ background: item.mediaType === 'anime' ? '#f59e0b' : item.mediaType === 'series' ? '#8b5cf6' : '#06b6d4' }}>{typeLabel}</span>
                          {item.year && <span className="poster-date-badge">{item.year}</span>}
                        </div>
                        <div className="poster-bottom-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span className="source-badge">{item.language || 'Global'}</span>
                          <button className="wiki-link" onClick={(e) => { e.stopPropagation(); toggleWatchlist(item); }}>⭐</button>
                        </div>
                      </div>
                      <div className="movie-info">
                        <div className="movie-title">{item.cleanTitle || item.title}</div>
                        <div className="movie-studio">🌐 {item.source}</div>
                        <div className="movie-cast">{item.quality}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {worldwideHasMore && (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.25rem' }}>
                  <button
                    className="btn btn-primary"
                    disabled={worldwideLoading}
                    onClick={() => runWorldwideSearch(null, worldwidePage + 1, true)}
                  >
                    {worldwideLoading ? '⟳ Loading more…' : `⬇ Load More (${worldwideResults.length} / ${worldwideTotal.toLocaleString()}+)`}
                  </button>
                </div>
              )}
              {worldwideResults.length === 0 && !worldwideLoading && (
                <p style={{ color: 'var(--muted)', textAlign: 'center', padding: '2rem 0' }}>
                  No results found for this filter. Try switching type or language above.
                </p>
              )}
            </div>
          )}

          {/* ════════════════════════════════
              WATCHLIST & OFFLINE CACHE
          ════════════════════════════════ */}
          {tab === 'watchlist' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div className="m3-card">
                <div className="card-header">
                  <div>
                    <div className="card-title" style={{ marginBottom: 0 }}>⭐ My Watchlist</div>
                    <div className="card-subtitle">Saved movies, web series, and anime across all sources</div>
                  </div>
                  <span className="badge badge-purple">{watchlist.length}</span>
                </div>
                {watchlist.length === 0 ? (
                  <p style={{ color: 'var(--muted)', textAlign: 'center', padding: '1.5rem 0' }}>Your watchlist is empty. Save items from Discovery or Worldwide Search!</p>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0.9rem' }}>
                    {watchlist.map((w) => (
                      <div key={w.movie_key} className="m3-card" style={{ padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{w.title}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text2)' }}>{w.year || CURRENT_YEAR} · {w.language || w.industry}</div>
                        <div style={{ display: 'flex', gap: '0.4rem', marginTop: 'auto' }}>
                          {w.page_url && (
                            <button className="btn btn-xs btn-primary" onClick={() => { setDownloadUrl(w.page_url); setTab('downloader'); }}>⬇ Download</button>
                          )}
                          <button className="btn btn-xs btn-ghost" onClick={() => toggleWatchlist({ cleanTitle: w.title, year: w.year })}>🗑 Remove</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Phase 3B: Smart Collections, Drag-and-Drop Reorder, Ratings & Notes */}
              <SmartCollectionsPanel
                apiBase={API}
                watchlist={watchlist}
                onRefreshWatchlist={fetchWatchlist}
                onToast={showToast}
                onDownloadUrl={(u) => { setDownloadUrl(u); setTab('downloader'); }}
              />

              <div className="m3-card">
                <div className="card-header">
                  <div>
                    <div className="card-title" style={{ marginBottom: 0 }}>📥 Offline Viewing Cache</div>
                    <div className="card-subtitle">Videos cached in browser storage for playback even without internet</div>
                  </div>
                  <span className="badge badge-green">{offlineSaved.length} cached</span>
                </div>
                {offlineSaved.length === 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    <p style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>
                      Pick any downloaded file from your Media Library below to cache it for offline playback:
                    </p>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      {flattenFiles(files).filter(f => f.type === 'file' && /\.(mp4|webm|mkv)$/i.test(f.name)).slice(0, 6).map(f => (
                        <button key={f.path} className="m3-pill" onClick={() => saveForOffline(f.path)}>
                          📥 Cache {f.name}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                    {offlineSaved.map((p) => (
                      <div key={p} className="m3-pill active" onClick={() => setActivePlayFile(p)}>
                        ▶ Play Offline: {p.split(/[\\/]/).pop()}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ════════════════════════════════
              MOOD-BASED RECOMMENDATIONS TAB
          ════════════════════════════════ */}
          {tab === 'mood' && (
            <MoodPage
              apiBase={API}
              catalogItems={[
                ...releases,
                ...worldwideResults,
                ...watchlist.map(w => ({ id: w.movie_key, title: w.title, cleanTitle: w.title, year: w.year, language: w.language, industry: w.industry, posterUrl: w.poster, downloadUrl: w.page_url })),
                ...flattenFiles(files).filter(f => f.type === 'file').map(f => ({ id: f.path, title: f.name, cleanTitle: f.name, industry: 'Library', path: f.path })),
              ]}
              onOpenMovie={setActiveDetailMovie}
              onPlayLocal={setActivePlayFile}
              onGetDownload={handleGetDownloadOptions}
              onQueueMovie={(m) => { enqueueDownloadUrl(m.downloadUrl, m.cleanTitle || m.title); showToast(`Queued "${m.cleanTitle || m.title}"`, 'success'); }}
              onTrailer={handleWatchTrailer}
              onWatchlist={toggleWatchlist}
              onToast={showToast}
            />
          )}

          {/* ════════════════════════════════
              WATCH PARTY TAB (LAN WEBSOCKETS)
          ════════════════════════════════ */}
          {tab === 'party' && (
            <WatchPartyPage
              apiBase={API}
              videoFiles={flattenFiles(files).filter(f => f.type === 'file' && /\.(mp4|mkv|webm|avi|mov)$/i.test(f.name))}
              remoteStatus={remoteStatus}
              onEnableRemote={handleEnableRemoteQuick}
              onToast={showToast}
            />
          )}

          {/* ════════════════════════════════
              CALENDAR TAB (PHASE 3D)
          ════════════════════════════════ */}
          {tab === 'calendar' && (
            <CalendarTab
              releases={releases}
              watchlist={watchlist}
              onOpenMovie={setActiveDetailMovie}
              onToggleWatchlist={toggleWatchlist}
            />
          )}

          {/* ════════════════════════════════
              SETTINGS TAB (PHASE 3I)
          ════════════════════════════════ */}
          {tab === 'settings' && (
            <SettingsTab
              apiBase={API}
              themePrefs={themePrefs}
              onChangeTheme={(next) => { setThemePrefs(next); showToast(`Theme updated: ${next.mode}`, 'info'); }}
              onToast={showToast}
              onOpenShortcuts={() => setShowShortcuts(true)}
              onRefreshAll={() => { fetchWatchlist(); fetchHistory(); fetchFiles(); fetchRemoteStatus(); }}
              remoteStatus={remoteStatus}
              onRefreshRemote={fetchRemoteStatus}
              onOpenWatchParty={() => setTab('party')}
            />
          )}

        </div>
      </main>

      <VideoModal
        filePath={activePlayFile}
        onClose={() => setActivePlayFile('')}
        onDownload={handleGetDownloadOptions}
        playlistFiles={flattenFiles(files).filter(f => f.type === 'file' && /\.(mp4|mkv|webm|avi|mov)$/i.test(f.name))}
        onSelectFile={setActivePlayFile}
      />
      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        navItems={NAV_ITEMS}
        movies={[...releases, ...worldwideResults]}
        onSelectTab={setTab}
        onSelectMovie={setActiveDetailMovie}
        onChangeTheme={(next) => { setThemePrefs(next); showToast(`Theme: ${next.mode}`, 'info'); }}
        themePrefs={themePrefs}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onRandomPick={() => {
          const pool = filteredMovies.length ? filteredMovies : releases;
          if (pool.length) setActiveDetailMovie(pool[Math.floor(Math.random() * pool.length)]);
        }}
        onEnableRemote={handleEnableRemoteQuick}
      />
      <ShortcutsModal open={showShortcuts} onClose={() => setShowShortcuts(false)} />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
