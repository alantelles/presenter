import {
    uploadImage,
    fetchImageList,
    uploadVideo,
    fetchVideoList,
    deleteVideo,
    emitImageContent,
    emitVideoContent,
    playVideo,
    pauseVideo,
    forwardVideo,
    rewindVideo,
    restartVideo,
    thumbUrl,
    videoContentUrl,
    fetchDownloaderStatus,
    downloadVideoWithProgress
} from '../images/client.js';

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

export function initMediaTab({ showToast, onContentChanged, onClearAll }) {
    const state = {
        images: [],
        videos: [],
        activeFilter: 'all',
        searchQuery: '',
        currentMain: null,
        selectedItem: null,
        downloaderAvailable: false
    };

    const playback = {
        videoName: null,
        isPlaying: false,
        currentTime: 0,
        duration: 0,
        lastTick: null,
        intervalId: null
    };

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
            btn.disabled = !isVideoLive;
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
        const clearBtn = document.getElementById('btn-clear-selection');

        if (state.selectedItem) {
            panel.classList.add('has-selection');
            const isVideo = state.selectedItem.type === 'VIDEO';
            badge.className = isVideo ? 'status-badge badge-video' : 'status-badge badge-image';
            badge.textContent = isVideo ? 'Vídeo Selecionado' : 'Imagem Selecionada';
            display.innerHTML = `<span>Pronto para exibir:</span> <span class="selected-name">${escapeHtml(state.selectedItem.name)}</span>`;
            goLiveBtn.disabled = false;
            goLiveBtn.innerHTML = isVideo ? '▶ Dar o Play no Vídeo' : '🖼️ Exibir Imagem no Telão';
            clearBtn.style.display = 'inline-flex';
        } else {
            panel.classList.remove('has-selection');
            badge.className = 'status-badge idle';
            badge.textContent = 'Nenhuma';
            display.innerHTML = '<span class="selection-hint">Clique em um card abaixo para selecionar uma imagem ou vídeo.</span>';
            goLiveBtn.disabled = true;
            goLiveBtn.innerHTML = '▶ Exibir no Telão';
            clearBtn.style.display = 'none';
        }
    }

    function updateActiveCardHighlight() {
        document.querySelectorAll('#gallery .media-card').forEach(card => {
            const type = card.dataset.type;
            const name = card.dataset.name;
            const isLive = state.currentMain && state.currentMain.type === type && state.currentMain.content === name;
            const isSelected = state.selectedItem && state.selectedItem.type === type && state.selectedItem.name === name;

            card.classList.toggle('is-active', Boolean(isLive));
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
                    btn.innerHTML = type === 'VIDEO' ? '▶ Dar o Play' : '🖼️ Exibir no Telão';
                } else {
                    btn.className = 'btn btn-card-action btn-secondary';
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
        try {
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
        document.getElementById('tab-all').textContent = `Todas (${state.images.length + state.videos.length})`;
        document.getElementById('tab-images').textContent = `Imagens (${state.images.length})`;
        document.getElementById('tab-videos').textContent = `Vídeos (${state.videos.length})`;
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

        mediaItems.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));

        if (mediaItems.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-gallery';
            empty.textContent = query
                ? 'Nenhuma mídia encontrada para a busca.'
                : 'Nenhuma mídia encontrada. Faça upload de imagens ou vídeos acima.';
            gallery.appendChild(empty);
            return;
        }

        for (const item of mediaItems) {
            const isVideo = item.type === 'VIDEO';
            const card = document.createElement('div');
            card.className = 'media-card';
            card.dataset.type = item.type;
            card.dataset.name = item.name;

            const thumbContainer = document.createElement('div');
            thumbContainer.className = 'media-thumb-container';

            const badge = document.createElement('div');
            badge.className = `media-badge ${isVideo ? 'badge-video' : 'badge-image'}`;
            badge.textContent = isVideo ? 'VÍDEO' : 'IMAGEM';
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

            if (isVideo) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn-card-delete';
                delBtn.title = 'Excluir vídeo';
                delBtn.textContent = '🗑️';
                delBtn.addEventListener('click', async e => {
                    e.stopPropagation();
                    if (!confirm(`Deseja realmente excluir o vídeo "${item.name}"?`)) return;
                    try {
                        await deleteVideo(item.name);
                        showToast(`Vídeo "${item.name}" excluído.`);
                        if (state.selectedItem && state.selectedItem.name === item.name) {
                            clearSelection();
                        }
                        await loadMediaData();
                        await onContentChanged?.();
                    } catch (err) {
                        showToast('Erro ao excluir: ' + err.message);
                    }
                });
                actions.appendChild(delBtn);
            }

            info.append(title, actions);
            card.append(thumbContainer, info);
            card.addEventListener('click', () => selectItem(item));
            gallery.appendChild(card);
        }

        updateActiveCardHighlight();
    }

    async function loadMediaData() {
        try {
            const [imgs, vids] = await Promise.all([
                fetchImageList().catch(() => []),
                fetchVideoList().catch(() => [])
            ]);
            state.images = imgs;
            state.videos = vids;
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
                if (isVideoFile(file)) {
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
    document.getElementById('btn-go-live').addEventListener('click', () => {
        if (state.selectedItem) triggerGoLive(state.selectedItem);
    });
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

    return {
        syncLiveContent: (currentMain) => {
            state.currentMain = currentMain;
            updateVideoControlBar();
            updateActiveCardHighlight();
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
