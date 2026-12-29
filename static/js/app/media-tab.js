import {
    uploadImage,
    fetchImageList,
    deleteImage,
    uploadVideo,
    fetchVideoList,
    deleteVideo,
    uploadAudio,
    fetchAudioList,
    deleteAudio,
    emitImageContent,
    emitVideoContent,
    playVideo,
    pauseVideo,
    forwardVideo,
    rewindVideo,
    restartVideo,
    playAudio,
    pauseAudio,
    forwardAudio,
    rewindAudio,
    seekAudio,
    restartAudio,
    stopAudio,
    setAudioVolume,
    setAudioLoop,
    setBgVideoSource,
    setBgVideoOpacity,
    thumbUrl,
    videoContentUrl,
    audioContentUrl,
    fetchDownloaderStatus,
    downloadVideoWithProgress
} from '../images/client.js';
import { setBgVideoState } from '../songs/client.js';

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatVideoTime(seconds) {
    if (isNaN(seconds) || seconds < 0) return '00:00';
    const s = Math.floor(seconds);
    const m = Math.floor(s / 60);
    const sec = s % 60;
    const h = Math.floor(m / 60);
    const min = m % 60;
    if (h > 0) {
        return `${h}:${min.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
    }
    return `${min.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
}

function isVideoFile(file) {
    if (file.type && file.type.startsWith('video/')) return true;
    const ext = file.name.split('.').pop().toLowerCase();
    return ['mp4', 'webm', 'ogg', 'ogv', 'mov', 'm4v', 'mkv'].includes(ext);
}

function isAudioFile(file) {
    if (file.type && file.type.startsWith('audio/')) return true;
    const ext = file.name.split('.').pop().toLowerCase();
    return ['mp3', 'wav', 'oga', 'opus', 'flac', 'm4a', 'aac'].includes(ext);
}

export function initMediaTab({ showToast, onContentChanged, onClearAll }) {
    const state = {
        images: [],
        videos: [],
        audios: [],
        activeFilter: 'all',
        searchQuery: '',
        currentMain: null,
        selectedItem: null,
        downloaderAvailable: false,
        liveConnected: false,
        bgVideoName: '',
        bgVideoEnabled: true,
        bgVideoOpacity: 0.9
    };

    const playback = {
        videoName: null,
        isPlaying: false,
        currentTime: 0,
        duration: 0,
        lastTick: null,
        intervalId: null
    };

    const audioState = {
        audioName: null,
        isPlaying: false,
        currentTime: 0,
        duration: 0,
        volume: 1,
        loop: false,
        lastTick: null,
        intervalId: null
    };

    function updateLiveConnectionBanner(liveState) {
        const banner = document.getElementById('live-connection-banner');
        const text = document.getElementById('live-connection-text');
        if (!banner || !text || !liveState) return;

        const count = Number(liveState.liveCount || 0);
        const audioCount = Number(liveState.liveAudioCount || 0);
        const wasConnected = state.liveConnected;
        state.liveConnected = count > 0;

        banner.style.display = 'flex';
        banner.classList.remove('is-offline', 'is-muted', 'is-online');

        if (count === 0) {
            banner.classList.add('is-offline');
            text.textContent = '⚠️ Nenhuma aba /live conectada. Abra o Telão para exibir mídias e reproduzir áudio.';
        } else if (audioCount === 0) {
            banner.classList.add('is-muted');
            text.textContent = `🔇 Telão conectado (${count} ${count === 1 ? 'aba' : 'abas'}), mas todas estão silenciadas (muted).`;
        } else {
            banner.classList.add('is-online');
            text.textContent = `🟢 Telão conectado (${count} ${count === 1 ? 'aba' : 'abas'}, ${audioCount} com áudio).`;
        }

        if (wasConnected !== state.liveConnected) {
            updateSelectionBar();
            updateVideoControlBar();
            updateAudioControlBar();
            updateActiveCardHighlight();
        }
    }

    function startAudioTicker() {
        if (audioState.intervalId) return;
        audioState.lastTick = performance.now();
        audioState.intervalId = setInterval(() => {
            const now = performance.now();
            const delta = (now - audioState.lastTick) / 1000;
            audioState.lastTick = now;

            if (audioState.isPlaying) {
                audioState.currentTime += delta;
                if (audioState.duration > 0 && audioState.currentTime >= audioState.duration) {
                    if (audioState.loop) {
                        audioState.currentTime = audioState.currentTime % audioState.duration;
                    } else {
                        audioState.currentTime = audioState.duration;
                        audioState.isPlaying = false;
                    }
                }
                updateAudioTimerDisplay();
                if (!audioState.isPlaying) updateAudioControlBar();
            }
        }, 250);
    }

    function stopAudioTicker() {
        if (audioState.intervalId) {
            clearInterval(audioState.intervalId);
            audioState.intervalId = null;
        }
    }

    function resetAudioState() {
        audioState.audioName = null;
        audioState.isPlaying = false;
        audioState.currentTime = 0;
        audioState.duration = 0;
        stopAudioTicker();
    }

    function fetchAudioDuration(audioName) {
        return new Promise(resolve => {
            const probe = new Audio();
            probe.preload = 'metadata';
            probe.src = audioContentUrl(audioName);
            probe.onloadedmetadata = () => resolve(isNaN(probe.duration) ? 0 : probe.duration);
            probe.onerror = () => resolve(0);
        });
    }

    function updateAudioTimerDisplay() {
        const cur = audioState.currentTime || 0;
        const dur = audioState.duration || 0;
        const rem = Math.max(0, dur - cur);

        const curEl = document.getElementById('ctrl-audio-current');
        const durEl = document.getElementById('ctrl-audio-duration');
        const remEl = document.getElementById('ctrl-audio-remaining');
        const progEl = document.getElementById('ctrl-audio-progress');

        if (curEl) curEl.textContent = formatVideoTime(cur);
        if (durEl) durEl.textContent = formatVideoTime(dur);
        if (remEl) remEl.textContent = formatVideoTime(rem);
        if (progEl) progEl.style.width = `${dur > 0 ? Math.min(100, (cur / dur) * 100) : 0}%`;
    }

    function updateAudioControlBar() {
        const panel = document.getElementById('audio-control-panel');
        if (!panel) return;
        const badge = document.getElementById('audio-status-badge');
        const display = document.getElementById('current-audio-display');
        const timerRow = document.getElementById('audio-timer-row');
        const hasAudio = Boolean(audioState.audioName);

        panel.querySelectorAll('.video-controls-row .btn').forEach(btn => {
            if (btn.id === 'btn-audio-stop') {
                btn.disabled = !hasAudio;
            } else {
                btn.disabled = !hasAudio || !state.liveConnected;
            }
        });
        const volSlider = document.getElementById('audio-volume');
        const loopToggle = document.getElementById('audio-loop-toggle');
        if (volSlider) volSlider.disabled = !hasAudio || !state.liveConnected;
        if (loopToggle) loopToggle.disabled = !hasAudio || !state.liveConnected;

        if (hasAudio) {
            panel.classList.add('active');
            display.innerHTML = `<span>Áudio no telão (/live):</span> <span class="current-video-name">${escapeHtml(audioState.audioName)}</span>`;
            if (timerRow) timerRow.style.display = 'block';
            if (audioState.isPlaying) {
                badge.className = 'status-badge live';
                badge.textContent = 'NO AR';
            } else {
                badge.className = 'status-badge paused';
                badge.textContent = 'PAUSADO';
            }
        } else {
            panel.classList.remove('active');
            badge.className = 'status-badge idle';
            badge.textContent = 'Parado';
            if (timerRow) timerRow.style.display = 'none';
            display.innerHTML = '<span>Nenhum áudio em reprodução no telão.</span>';
        }

        updateAudioTimerDisplay();
        updateActiveCardHighlight();
    }

    async function syncRemoteAudioState(remote) {
        const prevName = audioState.audioName;
        audioState.audioName = remote.name;
        audioState.isPlaying = Boolean(remote.playing);
        audioState.volume = typeof remote.volume === 'number' ? remote.volume : 1;
        audioState.loop = Boolean(remote.loop);

        const volSlider = document.getElementById('audio-volume');
        const volLabel = document.getElementById('audio-volume-label');
        const loopToggle = document.getElementById('audio-loop-toggle');
        if (volSlider && document.activeElement !== volSlider) {
            const pct = Math.round(audioState.volume * 100);
            volSlider.value = String(pct);
            if (volLabel) volLabel.textContent = `${pct}%`;
        }
        if (loopToggle) {
            loopToggle.checked = audioState.loop;
        }

        if (prevName !== remote.name) {
            audioState.currentTime = 0;
            audioState.duration = await fetchAudioDuration(remote.name);
        }

        if (audioState.isPlaying) {
            audioState.lastTick = performance.now();
            startAudioTicker();
        }
        updateAudioControlBar();
    }

    async function playRemoteAudio(name) {
        if (!name) return;
        if (audioState.audioName !== name) {
            audioState.audioName = name;
            audioState.currentTime = 0;
            audioState.duration = await fetchAudioDuration(name);
        } else if (audioState.duration > 0 && audioState.currentTime >= audioState.duration) {
            audioState.currentTime = 0;
        }
        audioState.isPlaying = true;
        audioState.lastTick = performance.now();
        startAudioTicker();
        updateAudioControlBar();

        await playAudio(name);
        await setAudioVolume(audioState.volume);
        await setAudioLoop(audioState.loop);
        showToast(`🔊 Áudio "${name}" enviado para o telão (/live)!`);
    }

    async function stopRemoteAudio() {
        resetAudioState();
        updateAudioControlBar();
        await stopAudio();
    }

    function stopPlaybackTicker() {
        if (playback.intervalId) {
            clearInterval(playback.intervalId);
            playback.intervalId = null;
        }
    }

    function updateTimerDisplay() {
        const cur = playback.currentTime || 0;
        const dur = playback.duration || 0;
        const rem = Math.max(0, dur - cur);

        document.getElementById('ctrl-video-current').textContent = formatVideoTime(cur);
        document.getElementById('ctrl-video-duration').textContent = formatVideoTime(dur);
        document.getElementById('ctrl-video-remaining').textContent = formatVideoTime(rem);
        document.getElementById('ctrl-video-progress').style.width = `${dur > 0 ? (cur / dur) * 100 : 0}%`;

        const badgeEl = document.getElementById('video-status-badge');
        const isVideoLive = state.currentMain && state.currentMain.type === 'VIDEO' && Boolean(state.currentMain.content);
        if (badgeEl && isVideoLive) {
            if (playback.isPlaying) {
                badgeEl.className = 'status-badge live';
                badgeEl.textContent = 'NO AR';
            } else {
                badgeEl.className = 'status-badge paused';
                badgeEl.textContent = 'PAUSADO';
            }
        }
    }

    function startPlaybackTicker() {
        if (playback.intervalId) return;
        playback.lastTick = performance.now();
        playback.intervalId = setInterval(() => {
            const now = performance.now();
            const delta = (now - playback.lastTick) / 1000;
            playback.lastTick = now;
            if (playback.isPlaying && playback.duration > 0) {
                playback.currentTime += delta;
                if (playback.currentTime >= playback.duration) {
                    playback.currentTime = playback.duration;
                    playback.isPlaying = false;
                }
                updateTimerDisplay();
            }
        }, 250);
    }

    function fetchVideoDuration(videoName) {
        return new Promise(resolve => {
            const cardVid = document.querySelector(`.media-card[data-name="${CSS.escape(videoName)}"][data-type="VIDEO"] video`);
            if (cardVid && cardVid.duration && !isNaN(cardVid.duration) && cardVid.duration > 0) {
                resolve(cardVid.duration);
                return;
            }
            const probe = document.createElement('video');
            probe.preload = 'metadata';
            probe.src = videoContentUrl(videoName);
            probe.onloadedmetadata = () => resolve(probe.duration || 0);
            probe.onerror = () => resolve(0);
        });
    }

    async function updateVideoControlBar() {
        const panel = document.getElementById('video-control-panel');
        const badge = document.getElementById('video-status-badge');
        const display = document.getElementById('current-video-display');
        const timerRow = document.getElementById('video-timer-row');
        const isVideoLive = state.currentMain && state.currentMain.type === 'VIDEO' && Boolean(state.currentMain.content);

        panel.querySelectorAll('.video-controls-row .btn').forEach(btn => {
            if (btn.id === 'btn-video-stop') {
                btn.disabled = !isVideoLive;
            } else {
                btn.disabled = !isVideoLive || !state.liveConnected;
            }
        });

        if (isVideoLive) {
            panel.classList.add('active');
            display.innerHTML = `<span>Em reprodução no telão:</span> <span class="current-video-name">${escapeHtml(state.currentMain.content)}</span>`;
            timerRow.style.display = 'block';

            if (playback.videoName !== state.currentMain.content) {
                playback.videoName = state.currentMain.content;
                playback.currentTime = 0;
                playback.isPlaying = false;
                playback.duration = await fetchVideoDuration(state.currentMain.content);
            }
            updateTimerDisplay();
        } else {
            panel.classList.remove('active');
            badge.className = 'status-badge idle';
            badge.textContent = 'Parado';
            timerRow.style.display = 'none';

            playback.videoName = null;
            playback.isPlaying = false;
            playback.currentTime = 0;
            playback.duration = 0;
            stopPlaybackTicker();

            if (state.currentMain && state.currentMain.type === 'IMAGE' && state.currentMain.content) {
                display.innerHTML = `<span>Imagem no ar:</span> <span class="current-video-name">${escapeHtml(state.currentMain.content)}</span>`;
            } else {
                display.innerHTML = '<span>Nenhum vídeo em exibição no momento.</span>';
            }
        }
    }

    function updateSelectionBar() {
        const panel = document.getElementById('selection-panel');
        const badge = document.getElementById('selection-badge');
        const display = document.getElementById('selection-display');
        const goLiveBtn = document.getElementById('btn-go-live');
        const bgVideoBtn = document.getElementById('btn-set-bg-video');
        const clearBtn = document.getElementById('btn-clear-selection');

        if (state.selectedItem) {
            panel.classList.add('has-selection');
            const isVideo = state.selectedItem.type === 'VIDEO';
            const isAudio = state.selectedItem.type === 'AUDIO';
            badge.className = isVideo
                ? 'status-badge badge-video'
                : (isAudio ? 'status-badge badge-audio' : 'status-badge badge-image');
            badge.textContent = isVideo
                ? 'Vídeo Selecionado'
                : (isAudio ? 'Áudio Selecionado' : 'Imagem Selecionada');
            display.innerHTML = isAudio
                ? `<span>Pronto para tocar no telão (/live):</span> <span class="selected-name">${escapeHtml(state.selectedItem.name)}</span>`
                : `<span>Pronto para exibir:</span> <span class="selected-name">${escapeHtml(state.selectedItem.name)}</span>`;
            goLiveBtn.disabled = !state.liveConnected;
            goLiveBtn.title = state.liveConnected ? '' : 'Abra uma aba /live para exibir mídias no telão.';
            goLiveBtn.innerHTML = isVideo
                ? '▶ Dar o Play no Vídeo'
                : (isAudio ? '🔊 Tocar Áudio no Telão' : '🖼️ Exibir Imagem no Telão');
            if (bgVideoBtn) {
                bgVideoBtn.style.display = isVideo ? 'inline-flex' : 'none';
                bgVideoBtn.disabled = !state.liveConnected;
                bgVideoBtn.title = state.liveConnected
                    ? 'Coloca o vídeo no fundo (#bgvideo), em loop e sem som, para rodar junto com letras e áudio.'
                    : 'Abra uma aba /live para alterar o vídeo de fundo.';
            }
            clearBtn.style.display = 'inline-flex';
        } else {
            panel.classList.remove('has-selection');
            badge.className = 'status-badge idle';
            badge.textContent = 'Nenhuma';
            display.innerHTML = '<span class="selection-hint">Clique em um card abaixo para selecionar uma imagem, vídeo ou áudio.</span>';
            goLiveBtn.disabled = true;
            goLiveBtn.innerHTML = '▶ Exibir no Telão';
            if (bgVideoBtn) {
                bgVideoBtn.style.display = 'none';
            }
            clearBtn.style.display = 'none';
        }
    }

    function updateActiveCardHighlight() {
        document.querySelectorAll('#gallery .media-card').forEach(card => {
            const type = card.dataset.type;
            const name = card.dataset.name;
            const isLive = type !== 'AUDIO' && state.currentMain && state.currentMain.type === type && state.currentMain.content === name;
            const isAudioActive = type === 'AUDIO' && audioState.audioName === name;
            const isSelected = state.selectedItem && state.selectedItem.type === type && state.selectedItem.name === name;

            card.classList.toggle('is-active', Boolean(isLive));
            card.classList.toggle('is-audio-active', Boolean(isAudioActive));
            card.classList.toggle('is-selected', Boolean(isSelected));

            const thumb = card.querySelector('.media-thumb-container');
            let liveTag = card.querySelector('.live-tag');
            if (isLive && !liveTag) {
                liveTag = document.createElement('div');
                liveTag.className = 'live-tag';
                liveTag.textContent = '● NO AR';
                thumb.appendChild(liveTag);
            } else if (!isLive && liveTag) {
                liveTag.remove();
            }

            let audioTag = card.querySelector('.audio-live-tag');
            if (isAudioActive) {
                if (!audioTag) {
                    audioTag = document.createElement('div');
                    audioTag.className = 'audio-live-tag';
                    thumb.appendChild(audioTag);
                }
                audioTag.textContent = audioState.isPlaying ? '🔊 NO AR' : '⏸ PAUSADO';
            } else if (audioTag) {
                audioTag.remove();
            }

            const isBgVideo = type === 'VIDEO' && Boolean(state.bgVideoName) && state.bgVideoName === name;
            card.classList.toggle('is-bg-video', isBgVideo);
            let bgTag = card.querySelector('.bg-video-tag');
            if (isBgVideo && !bgTag) {
                bgTag = document.createElement('div');
                bgTag.className = 'bg-video-tag';
                bgTag.textContent = '🔁 FUNDO';
                thumb.appendChild(bgTag);
            } else if (!isBgVideo && bgTag) {
                bgTag.remove();
            }

            let selTag = card.querySelector('.selected-tag');
            if (isSelected && !selTag) {
                selTag = document.createElement('div');
                selTag.className = 'selected-tag';
                selTag.textContent = '✓ SELECIONADO';
                thumb.appendChild(selTag);
            } else if (!isSelected && selTag) {
                selTag.remove();
            }

            const btn = card.querySelector('.btn-card-action');
            if (btn) {
                if (isSelected) {
                    btn.className = 'btn btn-card-action btn-success';
                    btn.disabled = !state.liveConnected;
                    btn.title = state.liveConnected ? '' : 'Abra uma aba /live para exibir mídias no telão.';
                    btn.innerHTML = type === 'VIDEO'
                        ? '▶ Dar o Play'
                        : (type === 'AUDIO' ? '🔊 Tocar no Telão' : '🖼️ Exibir no Telão');
                } else {
                    btn.className = 'btn btn-card-action btn-secondary';
                    btn.disabled = false;
                    btn.title = '';
                    btn.innerHTML = 'Selecionar';
                }
            }
        });
    }

    function selectItem(item) {
        if (state.selectedItem && state.selectedItem.name === item.name && state.selectedItem.type === item.type) {
            return;
        }
        state.selectedItem = item;
        updateSelectionBar();
        updateActiveCardHighlight();
    }

    function clearSelection() {
        state.selectedItem = null;
        updateSelectionBar();
        updateActiveCardHighlight();
    }

    async function triggerGoLive(item) {
        if (!item) return;
        if (!state.liveConnected) {
            showToast('⚠️ Nenhuma aba /live aberta. Abra o Telão antes de exibir mídias.');
            return;
        }
        try {
            if (item.type === 'AUDIO') {
                await playRemoteAudio(item.name);
                return;
            }
            if (item.type === 'VIDEO') {
                playback.videoName = item.name;
                playback.currentTime = 0;
                playback.isPlaying = true;
                startPlaybackTicker();
                playback.duration = await fetchVideoDuration(item.name);
                updateTimerDisplay();
                await emitVideoContent(item.name);
                showToast(`🎬 Vídeo "${item.name}" no ar!`);
            } else {
                playback.videoName = null;
                playback.isPlaying = false;
                playback.currentTime = 0;
                stopPlaybackTicker();
                await emitImageContent(item.name);
                showToast(`🖼️ Imagem "${item.name}" no ar!`);
            }
            await onContentChanged?.();
        } catch (err) {
            showToast('Erro ao exibir: ' + err.message);
        }
    }

    function updateTabCounters() {
        document.getElementById('tab-all').textContent = `Todas (${state.images.length + state.videos.length + state.audios.length})`;
        document.getElementById('tab-images').textContent = `Imagens (${state.images.length})`;
        document.getElementById('tab-videos').textContent = `Vídeos (${state.videos.length})`;
        const tabAudios = document.getElementById('tab-audios');
        if (tabAudios) {
            tabAudios.textContent = `Áudios (${state.audios.length})`;
        }
    }

    function renderGallery() {
        const gallery = document.getElementById('gallery');
        gallery.innerHTML = '';

        const query = state.searchQuery.toLowerCase().trim();
        const mediaItems = [];

        if (state.activeFilter === 'all' || state.activeFilter === 'images') {
            state.images.forEach(name => {
                if (!query || name.toLowerCase().includes(query)) mediaItems.push({ name, type: 'IMAGE' });
            });
        }
        if (state.activeFilter === 'all' || state.activeFilter === 'videos') {
            state.videos.forEach(name => {
                if (!query || name.toLowerCase().includes(query)) mediaItems.push({ name, type: 'VIDEO' });
            });
        }
        if (state.activeFilter === 'all' || state.activeFilter === 'audios') {
            state.audios.forEach(name => {
                if (!query || name.toLowerCase().includes(query)) mediaItems.push({ name, type: 'AUDIO' });
            });
        }

        mediaItems.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));

        if (mediaItems.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-gallery';
            empty.textContent = query
                ? 'Nenhuma mídia encontrada para a busca.'
                : 'Nenhuma mídia encontrada. Faça upload de imagens, vídeos ou áudios acima.';
            gallery.appendChild(empty);
            return;
        }

        for (const item of mediaItems) {
            const isVideo = item.type === 'VIDEO';
            const isAudio = item.type === 'AUDIO';
            const card = document.createElement('div');
            card.className = 'media-card';
            card.dataset.type = item.type;
            card.dataset.name = item.name;

            const thumbContainer = document.createElement('div');
            thumbContainer.className = 'media-thumb-container';

            const badge = document.createElement('div');
            badge.className = `media-badge ${isVideo ? 'badge-video' : (isAudio ? 'badge-audio' : 'badge-image')}`;
            badge.textContent = isVideo ? 'VÍDEO' : (isAudio ? 'ÁUDIO' : 'IMAGEM');
            thumbContainer.appendChild(badge);

            if (isVideo) {
                const vid = document.createElement('video');
                vid.src = `${videoContentUrl(item.name)}#t=0.1`;
                vid.preload = 'metadata';
                vid.muted = true;
                vid.playsInline = true;
                thumbContainer.appendChild(vid);

                const durationBadge = document.createElement('div');
                durationBadge.className = 'video-duration-badge';
                durationBadge.textContent = '--:--';
                thumbContainer.appendChild(durationBadge);

                vid.addEventListener('loadedmetadata', () => {
                    if (vid.duration && !isNaN(vid.duration)) {
                        durationBadge.textContent = formatVideoTime(vid.duration);
                    }
                });
            } else if (isAudio) {
                const placeholder = document.createElement('div');
                placeholder.style.cssText = 'width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:36px;color:#5eead4;background:radial-gradient(circle at center, rgba(13,148,136,0.25) 0%, #0d0e12 75%);';
                placeholder.textContent = '🎵';
                thumbContainer.appendChild(placeholder);

                const durationBadge = document.createElement('div');
                durationBadge.className = 'video-duration-badge';
                durationBadge.textContent = '--:--';
                thumbContainer.appendChild(durationBadge);

                const probeAudio = new Audio();
                probeAudio.preload = 'metadata';
                probeAudio.src = audioContentUrl(item.name);
                probeAudio.addEventListener('loadedmetadata', () => {
                    if (probeAudio.duration && !isNaN(probeAudio.duration)) {
                        durationBadge.textContent = formatVideoTime(probeAudio.duration);
                    }
                });
            } else {
                const img = document.createElement('img');
                img.src = thumbUrl(item.name);
                img.alt = item.name;
                img.loading = 'lazy';
                img.onerror = () => {
                    img.style.display = 'none';
                    thumbContainer.textContent = '🖼️ Imagem';
                };
                thumbContainer.appendChild(img);
            }

            const info = document.createElement('div');
            info.className = 'media-info';

            const title = document.createElement('div');
            title.className = 'media-name';
            title.textContent = item.name;
            title.title = item.name;

            const actions = document.createElement('div');
            actions.className = 'media-actions';

            const actionBtn = document.createElement('button');
            actionBtn.type = 'button';
            actionBtn.className = 'btn btn-card-action btn-secondary';
            actionBtn.textContent = 'Selecionar';
            actionBtn.addEventListener('click', async e => {
                e.stopPropagation();
                if (state.selectedItem && state.selectedItem.name === item.name && state.selectedItem.type === item.type) {
                    await triggerGoLive(item);
                } else {
                    selectItem(item);
                }
            });
            actions.appendChild(actionBtn);

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-card-delete';
            delBtn.title = isAudio ? 'Excluir áudio' : (isVideo ? 'Excluir vídeo' : 'Excluir imagem');
            delBtn.textContent = '🗑️';
            delBtn.addEventListener('click', async e => {
                e.stopPropagation();
                const label = isAudio ? 'áudio' : (isVideo ? 'vídeo' : 'imagem');
                if (!confirm(`Deseja realmente excluir ${isAudio || isVideo ? 'o' : 'a'} ${label} "${item.name}"?`)) return;
                try {
                    if (isAudio) {
                        await deleteAudio(item.name);
                        if (audioState.audioName === item.name) {
                            await stopRemoteAudio();
                        }
                        showToast(`Áudio "${item.name}" excluído.`);
                    } else if (isVideo) {
                        await deleteVideo(item.name);
                        if (state.bgVideoName === item.name) {
                            await setBgVideoSource('').catch(() => {});
                            state.bgVideoName = '';
                            updateBgVideoStatusRow();
                        }
                        showToast(`Vídeo "${item.name}" excluído.`);
                    } else {
                        await deleteImage(item.name);
                        showToast(`Imagem "${item.name}" excluída.`);
                    }
                    if (state.selectedItem && state.selectedItem.name === item.name && state.selectedItem.type === item.type) {
                        clearSelection();
                    }
                    await loadMediaData();
                    await onContentChanged?.();
                } catch (err) {
                    showToast('Erro ao excluir: ' + err.message);
                }
            });
            actions.appendChild(delBtn);

            info.append(title, actions);
            card.append(thumbContainer, info);
            card.addEventListener('click', () => selectItem(item));
            gallery.appendChild(card);
        }

        updateActiveCardHighlight();
    }

    async function loadMediaData() {
        try {
            const [imgs, vids, auds] = await Promise.all([
                fetchImageList().catch(() => []),
                fetchVideoList().catch(() => []),
                fetchAudioList().catch(() => [])
            ]);
            state.images = imgs;
            state.videos = vids;
            state.audios = auds;
            updateTabCounters();
            renderGallery();
        } catch (err) {
            showToast('Erro ao carregar mídias: ' + err.message);
        }
    }

    // Upload & DropZone
    const dropZone = document.getElementById('drop-zone');
    const fileInput = document.getElementById('file-input');
    dropZone.addEventListener('click', () => fileInput.click());

    async function handleFilesUpload(files) {
        if (!files || !files.length) return;
        const dropText = document.getElementById('drop-zone-text');
        const originalText = dropText.textContent;
        dropText.textContent = `Enviando ${files.length} arquivo(s)...`;

        let successCount = 0;
        const errors = [];
        for (const file of Array.from(files)) {
            try {
                if (isAudioFile(file)) {
                    await uploadAudio(file);
                } else if (isVideoFile(file)) {
                    await uploadVideo(file);
                } else {
                    await uploadImage(file);
                }
                successCount++;
            } catch (err) {
                errors.push(`${file.name}: ${err.message}`);
            }
        }
        dropText.textContent = originalText;
        if (successCount > 0) showToast(`${successCount} arquivo(s) enviado(s) com sucesso!`);
        if (errors.length > 0) alert('Avisos durante o envio:\n' + errors.join('\n'));
        await loadMediaData();
    }

    fileInput.addEventListener('change', async () => {
        await handleFilesUpload(fileInput.files);
        fileInput.value = '';
    });

    ['dragenter', 'dragover'].forEach(ev => {
        dropZone.addEventListener(ev, e => {
            e.preventDefault();
            e.stopPropagation();
            dropZone.classList.add('dragover');
        });
    });

    ['dragleave', 'drop'].forEach(ev => {
        dropZone.addEventListener(ev, e => {
            e.preventDefault();
            e.stopPropagation();
            dropZone.classList.remove('dragover');
        });
    });

    dropZone.addEventListener('drop', async e => {
        await handleFilesUpload(e.dataTransfer.files);
    });

    // Playback & Selection controls
    function updateBgVideoStatusRow() {
        const row = document.getElementById('bg-video-status-row');
        const nameEl = document.getElementById('bg-video-status-name');
        if (!row || !nameEl) return;
        if (state.bgVideoName) {
            row.style.display = 'flex';
            nameEl.textContent = state.bgVideoName;
        } else {
            row.style.display = 'none';
            nameEl.textContent = '';
        }
    }

    document.getElementById('btn-go-live').addEventListener('click', () => {
        if (state.selectedItem) triggerGoLive(state.selectedItem);
    });
    document.getElementById('btn-set-bg-video')?.addEventListener('click', async () => {
        if (!state.selectedItem || state.selectedItem.type !== 'VIDEO') return;
        if (!state.liveConnected) {
            showToast('⚠️ Nenhuma aba /live aberta. Abra o Telão antes de definir o vídeo de fundo.');
            return;
        }
        try {
            const snap = await setBgVideoSource(state.selectedItem.name, state.bgVideoEnabled);
            state.bgVideoName = snap.bgVideoName || state.selectedItem.name;
            updateBgVideoStatusRow();
            updateActiveCardHighlight();
            showToast(state.bgVideoEnabled
                ? `🔁 "${state.selectedItem.name}" definido como vídeo de fundo (loop, sem som)!`
                : `🔁 "${state.selectedItem.name}" definido como vídeo de fundo (atualmente oculto por "Exibir vídeo").`);
        } catch (err) {
            showToast('Erro ao definir fundo: ' + err.message);
        }
    });
    document.getElementById('btn-reset-bg-video')?.addEventListener('click', async () => {
        try {
            await setBgVideoSource('');
            state.bgVideoName = '';
            updateBgVideoStatusRow();
            updateActiveCardHighlight();
            showToast(state.bgVideoEnabled
                ? '↺ Vídeo de fundo restaurado para o padrão.'
                : '↺ Vídeo de fundo restaurado para o padrão (mantido oculto conforme "Exibir vídeo").');
        } catch (err) {
            showToast('Erro ao restaurar fundo: ' + err.message);
        }
    });
    let isUpdatingBgVideo = false;
    const toggleVideoCheckbox = document.getElementById('toggle-video');
    if (toggleVideoCheckbox) {
        toggleVideoCheckbox.addEventListener('change', async e => {
            const enabled = e.target.checked;
            isUpdatingBgVideo = true;
            try {
                const updated = await setBgVideoState(enabled);
                state.bgVideoEnabled = Boolean(updated.bgVideoEnabled);
                toggleVideoCheckbox.checked = state.bgVideoEnabled;
            } catch {
                toggleVideoCheckbox.checked = !enabled;
                showToast('Erro ao atualizar exibição do vídeo de fundo.');
            } finally {
                isUpdatingBgVideo = false;
            }
        });
    }

    const bgOpacitySlider = document.getElementById('bg-video-opacity');
    const bgOpacityLabel = document.getElementById('bg-video-opacity-label');
    if (bgOpacitySlider) {
        let opacityTimer = null;
        bgOpacitySlider.addEventListener('input', () => {
            const pct = Number(bgOpacitySlider.value);
            state.bgVideoOpacity = Math.max(0, Math.min(1, pct / 100));
            if (bgOpacityLabel) bgOpacityLabel.textContent = `${pct}%`;
            clearTimeout(opacityTimer);
            opacityTimer = setTimeout(() => {
                setBgVideoOpacity(state.bgVideoOpacity).catch(err => {
                    showToast('Erro ao ajustar opacidade: ' + err.message);
                });
            }, 120);
        });
    }
    document.getElementById('btn-clear-selection').addEventListener('click', clearSelection);

    document.getElementById('btn-video-restart').addEventListener('click', async () => {
        playback.currentTime = 0;
        playback.isPlaying = false;
        updateTimerDisplay();
        await restartVideo();
        showToast('⏮ Vídeo reiniciado no início (0:00) e pausado.');
    });

    document.getElementById('btn-video-rewind').addEventListener('click', async () => {
        playback.currentTime = Math.max(0, playback.currentTime - 10);
        playback.lastTick = performance.now();
        updateTimerDisplay();
        await rewindVideo(10);
        showToast('⏪ Comando enviado: Voltar -10s');
    });

    document.getElementById('btn-video-play').addEventListener('click', async () => {
        playback.isPlaying = true;
        if (playback.duration > 0 && playback.currentTime >= playback.duration) {
            playback.currentTime = 0;
        }
        playback.lastTick = performance.now();
        startPlaybackTicker();
        updateTimerDisplay();
        await playVideo();
        showToast('▶ Comando enviado: Reproduzir vídeo');
    });

    document.getElementById('btn-video-pause').addEventListener('click', async () => {
        playback.isPlaying = false;
        updateTimerDisplay();
        await pauseVideo();
        showToast('⏸ Comando enviado: Pausar vídeo');
    });

    document.getElementById('btn-video-forward').addEventListener('click', async () => {
        playback.currentTime = Math.min(playback.duration || 0, playback.currentTime + 10);
        playback.lastTick = performance.now();
        updateTimerDisplay();
        await forwardVideo(10);
        showToast('⏩ Comando enviado: Avançar +10s');
    });

    document.getElementById('btn-video-stop').addEventListener('click', () => {
        onClearAll?.();
    });

    // Audio playback controls (remote on /live)
    document.getElementById('btn-audio-play')?.addEventListener('click', async () => {
        if (!audioState.audioName) return;
        if (audioState.duration > 0 && audioState.currentTime >= audioState.duration) {
            audioState.currentTime = 0;
        }
        audioState.isPlaying = true;
        audioState.lastTick = performance.now();
        startAudioTicker();
        updateAudioControlBar();
        await playAudio();
        showToast('▶ Comando enviado: Reproduzir áudio no telão');
    });

    document.getElementById('btn-audio-pause')?.addEventListener('click', async () => {
        audioState.isPlaying = false;
        updateAudioControlBar();
        await pauseAudio();
        showToast('⏸ Comando enviado: Pausar áudio no telão');
    });

    document.getElementById('btn-audio-rewind')?.addEventListener('click', async () => {
        audioState.currentTime = Math.max(0, (audioState.currentTime || 0) - 10);
        audioState.lastTick = performance.now();
        updateAudioTimerDisplay();
        await rewindAudio(10);
        showToast('⏪ Comando enviado: Voltar áudio -10s');
    });

    document.getElementById('btn-audio-forward')?.addEventListener('click', async () => {
        const dur = audioState.duration || 0;
        audioState.currentTime = dur > 0 ? Math.min(dur, (audioState.currentTime || 0) + 10) : (audioState.currentTime || 0) + 10;
        audioState.lastTick = performance.now();
        updateAudioTimerDisplay();
        await forwardAudio(10);
        showToast('⏩ Comando enviado: Avançar áudio +10s');
    });

    document.getElementById('btn-audio-restart')?.addEventListener('click', async () => {
        audioState.currentTime = 0;
        audioState.isPlaying = false;
        updateAudioControlBar();
        await restartAudio();
        showToast('⏮ Áudio reiniciado no início (0:00) e pausado.');
    });

    document.getElementById('btn-audio-stop')?.addEventListener('click', async () => {
        await stopRemoteAudio();
        showToast('⏹ Áudio parado no telão.');
    });

    const audioTrack = document.getElementById('audio-timer-track');
    if (audioTrack) {
        audioTrack.addEventListener('click', async e => {
            if (!audioState.audioName || !audioState.duration || !state.liveConnected) return;
            const rect = audioTrack.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const target = ratio * audioState.duration;
            audioState.currentTime = target;
            audioState.lastTick = performance.now();
            updateAudioTimerDisplay();
            await seekAudio(target.toFixed(1));
        });
    }

    const audioVolSlider = document.getElementById('audio-volume');
    const audioVolLabel = document.getElementById('audio-volume-label');
    if (audioVolSlider) {
        let volTimer = null;
        audioVolSlider.addEventListener('input', () => {
            const val = Number(audioVolSlider.value);
            audioState.volume = Math.max(0, Math.min(1, val / 100));
            if (audioVolLabel) audioVolLabel.textContent = `${val}%`;
            clearTimeout(volTimer);
            volTimer = setTimeout(() => {
                setAudioVolume(audioState.volume);
            }, 120);
        });
    }

    const audioLoopToggle = document.getElementById('audio-loop-toggle');
    if (audioLoopToggle) {
        audioLoopToggle.addEventListener('change', async () => {
            audioState.loop = audioLoopToggle.checked;
            await setAudioLoop(audioState.loop);
        });
    }

    // Gallery filter & search
    document.querySelectorAll('#tab-view-media .tab-btn').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('#tab-view-media .tab-btn').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            state.activeFilter = tab.dataset.filter;
            renderGallery();
        });
    });

    document.getElementById('search-input').addEventListener('input', e => {
        state.searchQuery = e.target.value;
        renderGallery();
    });

    // Downloader status & form
    fetchDownloaderStatus()
        .then(status => {
            state.downloaderAvailable = Boolean(status.available);
            const alertBox = document.getElementById('tools-missing-alert');
            const alertMsg = document.getElementById('tools-missing-message');
            if (!state.downloaderAvailable) {
                alertBox.style.display = 'flex';
                if (status.message) alertMsg.textContent = status.message;
            } else {
                alertBox.style.display = 'none';
            }
        })
        .catch(() => {});

    const downloadForm = document.getElementById('url-download-form');
    downloadForm.addEventListener('submit', async e => {
        e.preventDefault();
        const input = document.getElementById('url-download-input');
        const url = input.value.trim();
        if (!url) return;

        if (!state.downloaderAvailable) {
            alert('As ferramentas necessárias (yt-dlp e ffmpeg) não estão instaladas no servidor.');
            return;
        }

        const submitBtn = document.getElementById('btn-submit-download');
        const btnIcon = document.getElementById('btn-download-icon');
        const btnLabel = document.getElementById('btn-download-label');
        const statusText = document.getElementById('download-status-text');
        const progressBox = document.getElementById('download-progress-box');
        const progressStatus = document.getElementById('download-progress-status');
        const progressPercent = document.getElementById('download-progress-percent');
        const progressFill = document.getElementById('download-progress-fill');

        input.disabled = true;
        submitBtn.disabled = true;
        btnIcon.textContent = '⏳';
        btnLabel.textContent = 'Baixando...';
        statusText.style.display = 'none';
        progressBox.style.display = 'block';
        progressStatus.textContent = 'Iniciando download...';
        progressPercent.textContent = '0%';
        progressFill.style.width = '0%';
        progressFill.classList.remove('processing');

        try {
            const res = await downloadVideoWithProgress(url, evt => {
                if (evt.status === 'downloading') {
                    const pct = Math.round(evt.percent || 0);
                    progressFill.classList.remove('processing');
                    progressFill.style.width = `${pct}%`;
                    progressPercent.textContent = `${pct}%`;
                    progressStatus.textContent = `Baixando vídeo... ${pct}%`;
                } else if (evt.status === 'processing') {
                    progressFill.classList.add('processing');
                    progressFill.style.width = '100%';
                    progressPercent.textContent = '';
                    progressStatus.textContent = 'Processando...';
                }
            });

            progressFill.style.width = '100%';
            progressPercent.textContent = '100%';
            progressStatus.textContent = 'Download concluído!';
            statusText.style.display = 'block';
            statusText.textContent = `✓ Vídeo "${res.name}" salvo com sucesso!`;
            showToast(`Vídeo "${res.name}" pronto para exibição!`);
            input.value = '';

            await loadMediaData();
            if (res.name) selectItem({ name: res.name, type: 'VIDEO' });
            setTimeout(() => { progressBox.style.display = 'none'; }, 3000);
        } catch (err) {
            progressBox.style.display = 'none';
            statusText.style.display = 'block';
            statusText.textContent = `Erro: ${err.message}`;
            showToast(`Erro no download: ${err.message}`);
        } finally {
            input.disabled = false;
            submitBtn.disabled = false;
            btnIcon.textContent = '📥';
            btnLabel.textContent = 'Baixar Vídeo';
        }
    });

    loadMediaData();
    updateAudioControlBar();

    return {
        syncLiveContent: (currentMain) => {
            state.currentMain = currentMain;
            updateVideoControlBar();
            updateActiveCardHighlight();
        },
        syncLiveState: async (liveState) => {
            if (!liveState) return;
            if (typeof liveState.bgVideoEnabled === 'boolean' && !isUpdatingBgVideo) {
                state.bgVideoEnabled = liveState.bgVideoEnabled;
                if (toggleVideoCheckbox) {
                    toggleVideoCheckbox.checked = state.bgVideoEnabled;
                }
            }
            if (typeof liveState.bgVideoOpacity === 'number') {
                state.bgVideoOpacity = liveState.bgVideoOpacity;
                const slider = document.getElementById('bg-video-opacity');
                const label = document.getElementById('bg-video-opacity-label');
                if (slider && document.activeElement !== slider) {
                    const pct = Math.round(liveState.bgVideoOpacity * 100);
                    slider.value = String(pct);
                    if (label) label.textContent = `${pct}%`;
                }
            }
            const nextBgName = liveState.bgVideoName || '';
            if (state.bgVideoName !== nextBgName) {
                state.bgVideoName = nextBgName;
                updateBgVideoStatusRow();
                updateActiveCardHighlight();
            }
            updateLiveConnectionBanner(liveState);
            if (liveState.audio) {
                await syncRemoteAudioState(liveState.audio);
            } else if (audioState.audioName) {
                resetAudioState();
                updateAudioControlBar();
            }
        },
        resetPlayback: () => {
            playback.isPlaying = false;
            playback.currentTime = 0;
            playback.videoName = null;
            playback.duration = 0;
            stopPlaybackTicker();
        }
    };
}
