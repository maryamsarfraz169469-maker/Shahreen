'use client';
import { useEffect, useRef, useState } from 'react';
import { CONFIG } from '@/lib/config';
import { DroneShow } from '@/lib/show';

export default function DroneStage() {
  const canvasRef = useRef(null);
  const audioRef = useRef(null);
  const showRef = useRef(null);
  const ctxRef = useRef(null);
  const hooked = useRef(false);
  const [ready, setReady] = useState(false);
  const [needSound, setNeedSound] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState('');
  const [hint, setHint] = useState(false);

  useEffect(() => {
    const show = new DroneShow(canvasRef.current, CONFIG, { isMuted: () => !audioRef.current || audioRef.current.muted });
    showRef.current = show;
    const audio = audioRef.current;
    audio.volume = 1;
    let cancelled = false;
    let waiting = false; // true while the song plays muted, waiting for the first tap

    // Beat-sync the show to the music. Only done when the audio context is really running,
    // so the song can never be silenced by it.
    const hookAnalyser = async () => {
      if (hooked.current) return;
      hooked.current = true;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        const ctx = new AC();
        if (ctx.state !== 'running') await ctx.resume().catch(() => {});
        if (ctx.state !== 'running') { ctx.close(); return; }
        const src = ctx.createMediaElementSource(audio);
        const an = ctx.createAnalyser();
        an.fftSize = 256;
        src.connect(an); an.connect(ctx.destination);
        ctxRef.current = ctx;
        show.setAnalyser(an);
      } catch { /* the built-in pulse is used instead */ }
    };

    let hintTimer;
    const showHint = () => { setHint(true); clearTimeout(hintTimer); hintTimer = setTimeout(() => setHint(false), 7000); };

    // First tap / key / click anywhere: turn the sound on (the song is already playing in sync).
    const events = ['pointerup', 'touchend', 'click', 'keydown'];
    const removeListeners = () => events.forEach((e) => window.removeEventListener(e, unlock, true));
    async function unlock() {
      try {
        audio.muted = false;
        await audio.play();
        waiting = false;
        removeListeners();
        setNeedSound(false);
        setMuted(false);
        showHint();
        hookAnalyser();
      } catch { /* try again on the next gesture */ }
    }

    // 1) try real autoplay with sound (allowed when the browser trusts the site)
    // 2) otherwise start the song MUTED right away (always allowed) and switch the sound on at the first touch
    async function startMusic() {
      try {
        audio.muted = false;
        await audio.play();
        hookAnalyser();
        showHint();
        return;
      } catch { /* blocked, fall through */ }
      try {
        audio.muted = true;
        await audio.play();
        waiting = true;
      } catch { /* even muted play was refused: wait for a gesture */ }
      setNeedSound(true);
      events.forEach((e) => window.addEventListener(e, unlock, true));
    }

    show.init().then(() => {
      if (cancelled) return;
      setReady(true);
      show.start();            // the show ALWAYS starts immediately
      startMusic();
    }).catch((e) => setError(e.message));

    // pause the song when the tab is hidden (saves battery), continue when it comes back
    const onVis = () => {
      if (document.hidden) audio.pause();
      else audio.play().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      cancelled = true;
      clearTimeout(hintTimer);
      removeListeners();
      document.removeEventListener('visibilitychange', onVis);
      show.destroy();
      audio.pause();
      ctxRef.current?.close?.().catch(() => {});
    };
  }, []);

  function toggleMute() {
    const a = audioRef.current;
    a.muted = !a.muted;
    setMuted(a.muted);
    if (!a.muted) a.play().catch(() => {});
  }

  return (
    <>
      <canvas ref={canvasRef} />
      <audio ref={audioRef} src={CONFIG.audioSrc} loop preload="auto" playsInline />
      {ready && <div className="headline">{CONFIG.headline}</div>}
      {ready && !needSound && <button className="mute" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? '🔇' : '🔊'}</button>}
      {needSound && <div className="soundbar">🔊 Tap anywhere for music</div>}
      {hint && !needSound && <div className="soundbar">🎈 Tap the screen to pop balloons!</div>}
      {!ready && <div className="loading">{error || 'Getting the drones ready…'}</div>}
    </>
  );
}
