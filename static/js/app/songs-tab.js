import {
    emitMainContent,
    setAuxContent,
    saveMedia,
    moveMedia,
    fetchLiveState,
    setBgVideoState,
    startRegressiveTimer,
    clearRegressiveTimer,
    fetchSongs,
    fetchSongContent,
    fetchSongFolders,
    fetchSongsFromFolder,
} from '../songs/client.js';
import { CHAT_NAME_STORAGE_KEY, sendSongLoadCommand } from '../songs/chat.js';

const REMOVE_FROM_LIST_DESTINATION = 'musicas/_removidas';
const CATEGORY_SONGS = 'songs';
const BLOCK_NAVIGATION_DEBOUNCE_MS = 50;
const BLOCK_NAVIGATION_DIRECTIONS = {
    ArrowLeft: -1,
    ArrowUp: -1,
    ArrowRight: 1,
    ArrowDown: 1
};

export function initSongsTab({ showToast, isTabActive, onContentChanged, onClearAll }) {
    let songCatalog = [];
    let blockNavigationTimeout = null;
    let hasPendingBlockNavigation = false;
    const activeBlockNavigationKeys = new Set();

    const blocksContainer = document.getElementById('blocos');
    const textInput = document.getElementById('text-to-show');
    const selectOptions = document.getElementById('select-text-options');
    const songsSplit = document.getElementById('songs-split');
    const mobileControlsBtn = document.getElementById('mobile-pane-controls');
    const mobileBlocksBtn = document.getElementById('mobile-pane-blocks');

    function setMobilePane(pane) {
        if (!songsSplit) return;
        songsSplit.dataset.mobilePane = pane;
        if (mobileControlsBtn && mobileBlocksBtn) {
            mobileControlsBtn.className = pane === 'controls' ? 'btn btn-primary' : 'btn btn-secondary';
            mobileBlocksBtn.className = pane === 'blocks' ? 'btn btn-primary' : 'btn btn-secondary';
        }
    }

    function removeBlockSelectedClass() {
        blocksContainer.querySelectorAll('.bloco-selected').forEach(el => {
            el.classList.remove('bloco-selected');
        });
    }

    function selectBlock(block) {
        removeBlockSelectedClass();
        block.classList.add('bloco-selected');
        block.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    async function sendBlockToLive() {
        if (blockNavigationTimeout !== null) {
            window.clearTimeout(blockNavigationTimeout);
            blockNavigationTimeout = null;
        }
        hasPendingBlockNavigation = false;

        const nextId = `bl${parseInt(this.id.replace('bl', ''), 10) + 1}`;
        let nextBlock = '';
        const nextEl = document.getElementById(nextId);
        if (nextEl) {
            nextBlock = nextEl.textContent
                .split('\n')
                .map(e => e.trim())
                .filter(e => !e.startsWith('meta:'))
                .slice(0, 3)
                .map(e => `meta:${e}`)
                .join('\n');
        }

        const content = this.textContent
            .split('\n')
            .map(e => e.trim())
            .filter(e => e.length > 1)
            .join('\n') + '\n' + nextBlock;

        selectBlock(this);
        this.classList.add('bloco-waiting');
        await emitMainContent(content);
        this.classList.remove('bloco-waiting');
        onContentChanged?.();
    }

    function createBlock(paragraph) {
        const block = document.createElement('div');
        block.classList.add('bloco');
        const isComment = paragraph[0] === ':';
        const text = isComment ? paragraph.slice(1) : paragraph;
        block.classList.add(isComment ? 'bloco-comment' : 'bloco-verse');

        const container = document.createElement('div');
        text.split('\n').forEach(line => {
            const p = document.createElement('p');
            p.textContent = line + '\n';
            container.appendChild(p);
        });
        block.appendChild(container);
        return { block, isComment };
    }

    function createBlocks(content = null) {
        const textToShow = typeof content === 'string'
            ? content.trim()
            : textInput.value.trim();

        if (typeof content !== 'string') {
            window.localStorage.setItem('lastText', textToShow);
        }

        const paragraphs = textToShow
            .split('\n\n')
            .map(line => line.trim())
            .filter(e => e.length > 0);

        blocksContainer.textContent = '';
        if (paragraphs.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-blocks';
            empty.textContent = 'Selecione uma música ou crie blocos no editor ao lado.';
            blocksContainer.appendChild(empty);
            return;
        }

        let index = 0;
        paragraphs.forEach(p => {
            const { block, isComment } = createBlock(p);
            if (!isComment) {
                block.id = `bl${index++}`;
                block.addEventListener('click', sendBlockToLive);
            }
            blocksContainer.appendChild(block);
        });
    }

    function navigateSelectedBlock(event) {
        if (!isTabActive()) return;
        const direction = BLOCK_NAVIGATION_DIRECTIONS[event.key];
        if (!direction) return;
        if (event.target.matches('input, textarea, select, [contenteditable="true"]')) return;

        const selectedBlock = blocksContainer.querySelector('.bloco-verse.bloco-selected');
        if (!selectedBlock) return;

        activeBlockNavigationKeys.add(event.key);
        event.preventDefault();
        window.clearTimeout(blockNavigationTimeout);
        blockNavigationTimeout = null;

        const blocks = Array.from(blocksContainer.querySelectorAll('.bloco-verse'));
        const nextIndex = blocks.indexOf(selectedBlock) + direction;
        if (nextIndex >= 0 && nextIndex < blocks.length) {
            selectBlock(blocks[nextIndex]);
            hasPendingBlockNavigation = true;
        }
    }

    function finishBlockNavigation(event) {
        if (!isTabActive() || !BLOCK_NAVIGATION_DIRECTIONS[event.key]) return;
        activeBlockNavigationKeys.delete(event.key);
        if (activeBlockNavigationKeys.size > 0 || !hasPendingBlockNavigation) return;

        blockNavigationTimeout = window.setTimeout(() => {
            blockNavigationTimeout = null;
            hasPendingBlockNavigation = false;
            const latestBlock = blocksContainer.querySelector('.bloco-verse.bloco-selected');
            if (latestBlock) {
                sendBlockToLive.call(latestBlock);
            }
        }, BLOCK_NAVIGATION_DEBOUNCE_MS);
    }

    async function loadTextFromBackend(song) {
        const cached = window.sessionStorage.getItem(`text:${song}`);
        if (cached) return cached;
        const content = await fetchSongContent(song);
        window.sessionStorage.setItem(`text:${song}`, content);
        return content;
    }

    function clearAllTextCache() {
        Object.keys(window.sessionStorage).forEach(key => {
            if (key.startsWith('text:')) {
                window.sessionStorage.removeItem(key);
            }
        });
    }

    async function getSongList() {
        const json = await fetchSongs();
        const mediaList = (json.mediaList || []).slice().sort();

        selectOptions.textContent = '';
        mediaList.forEach(songName => {
            const opt = document.createElement('option');
            opt.value = songName;
            opt.textContent = songName;
            selectOptions.appendChild(opt);
        });

        const triggers = document.getElementById('text-triggers');
        triggers.textContent = '';
        mediaList.forEach(songName => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'text-trigger-button';
            btn.value = songName;
            btn.textContent = songName.replace('.txt', '');
            btn.addEventListener('click', async () => {
                const text = await loadTextFromBackend(songName);
                createBlocks(text);
                setMobilePane('blocks');
            });
            triggers.appendChild(btn);
        });

        clearAllTextCache();
    }

    async function getSongFolders() {
        const json = await fetchSongFolders('musicas');
        const folderSelect = document.getElementById('folder-options');
        folderSelect.textContent = '';
        (json.mediaList || []).slice().sort().forEach(folder => {
            const opt = document.createElement('option');
            opt.value = folder;
            opt.textContent = folder;
            folderSelect.appendChild(opt);
        });
    }

    function normalizeSearch(value) {
        return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    }

    function renderSongSearchTable(rows) {
        const tbody = document.getElementById('tabela-lista-musicas');
        tbody.textContent = '';
        if (rows.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 2;
            td.textContent = 'Nenhuma música encontrada';
            tr.appendChild(td);
            tbody.appendChild(tr);
            return;
        }
        rows.forEach(item => {
            const tr = document.createElement('tr');
            const tdBtn = document.createElement('td');
            tdBtn.className = 'autosize';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-primary btn-sm';
            btn.textContent = 'Carregar';
            btn.addEventListener('click', async () => {
                textInput.value = await loadTextFromBackend(item.path);
                document.getElementById('modal-search-songs').hidden = true;
            });
            tdBtn.appendChild(btn);

            const tdName = document.createElement('td');
            tdName.textContent = item.name;
            tr.append(tdBtn, tdName);
            tbody.appendChild(tr);
        });
    }

    async function loadSongListFromFolder() {
        const folder = document.getElementById('folder-options').value;
        if (!folder) return;
        const json = await fetchSongsFromFolder('musicas', folder);
        const rows = (json.mediaList || []).map(name => ({
            name,
            path: `musicas/${folder}/${name}`
        }));
        renderSongSearchTable(rows);
    }

    async function loadSongCatalog() {
        const folders = ((await fetchSongFolders('musicas')).mediaList || [])
            .filter(folder => !folder.startsWith('_'));
        const songsByFolder = await Promise.all(folders.map(async folder => {
            const json = await fetchSongsFromFolder('musicas', folder);
            return (json.mediaList || []).map(song => ({
                name: song,
                path: `musicas/${folder}/${song}`
            }));
        }));
        songCatalog = songsByFolder.flat().sort((a, b) =>
            a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
        );
    }

    function searchSongs() {
        const query = normalizeSearch(document.getElementById('buscar-musicas').value.trim());
        if (!query) {
            loadSongListFromFolder();
            return;
        }
        const matches = songCatalog.filter(song =>
            normalizeSearch(song.name.replace(/\.txt$/i, '')).includes(query)
        );
        renderSongSearchTable(matches);
    }

    async function triggerTimer(horas, minutos) {
        const now = new Date();
        const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), horas, minutos, 0);
        const diff = Math.round((target.getTime() - now.getTime()) / 1000);
        if (diff <= 0) {
            showToast(`Horário ${horas}:${String(minutos).padStart(2, '0')} já passou hoje.`);
            return;
        }
        try {
            await startRegressiveTimer(diff);
            showToast(`⏱ Regressivo até ${horas}:${String(minutos).padStart(2, '0')} iniciado.`);
        } catch {
            showToast('Erro ao iniciar cronômetro.');
        }
    }

    // Event bindings
    document.addEventListener('keydown', navigateSelectedBlock);
    document.addEventListener('keyup', finishBlockNavigation);

    mobileControlsBtn?.addEventListener('click', () => setMobilePane('controls'));
    mobileBlocksBtn?.addEventListener('click', () => setMobilePane('blocks'));

    document.getElementById('process-text').addEventListener('click', () => {
        createBlocks();
        setMobilePane('blocks');
    });

    document.getElementById('clear-screen').addEventListener('click', () => {
        onClearAll?.();
    });

    document.getElementById('clear-text-input').addEventListener('click', () => {
        textInput.value = '';
    });

    let isUpdatingBgVideo = false;
    const toggleVideoCheckbox = document.getElementById('toggle-video');

    function syncLiveState(liveState) {
        if (!liveState || isUpdatingBgVideo || !toggleVideoCheckbox) return;
        if (typeof liveState.bgVideoEnabled === 'boolean') {
            toggleVideoCheckbox.checked = liveState.bgVideoEnabled;
        }
    }

    toggleVideoCheckbox.addEventListener('change', async (e) => {
        const enabled = e.target.checked;
        isUpdatingBgVideo = true;
        try {
            const state = await setBgVideoState(enabled);
            toggleVideoCheckbox.checked = Boolean(state.bgVideoEnabled);
        } catch {
            toggleVideoCheckbox.checked = !enabled;
            showToast('Erro ao atualizar exibição do vídeo de fundo.');
        } finally {
            isUpdatingBgVideo = false;
        }
    });

    document.getElementById('trigger-timer-1930').addEventListener('click', () => triggerTimer(19, 30));
    document.getElementById('trigger-timer-1800').addEventListener('click', () => triggerTimer(18, 0));
    document.getElementById('clear-regressive').addEventListener('click', async () => {
        try {
            await clearRegressiveTimer();
            showToast('Regressivo limpo.');
        } catch {
            showToast('Erro ao limpar cronômetro.');
        }
    });

    document.getElementById('carregar-lista-musicas').addEventListener('click', async () => {
        await getSongList();
        showToast('Lista de músicas atualizada!');
    });

    document.getElementById('carregar-blocos').addEventListener('click', async () => {
        const fileName = selectOptions.value;
        if (!fileName) return;
        const text = await loadTextFromBackend(fileName);
        createBlocks(text);
        setMobilePane('blocks');
    });

    document.getElementById('carregar-texto').addEventListener('click', async () => {
        const fileName = selectOptions.value;
        if (!fileName) return;
        textInput.value = await loadTextFromBackend(fileName);
    });

    document.getElementById('carregar-texto-para-todos').addEventListener('click', () => {
        const fileName = selectOptions.value;
        if (!fileName) {
            showToast('Selecione um texto para carregar.');
            return;
        }
        if (!sendSongLoadCommand(fileName)) {
            showToast('Chat desconectado. Não foi possível carregar para todos.');
        }
    });

    document.getElementById('remover-texto').addEventListener('click', async () => {
        const mediaId = selectOptions.value;
        if (!mediaId) return;
        const response = await moveMedia({
            mediaId,
            category: CATEGORY_SONGS,
            destination: REMOVE_FROM_LIST_DESTINATION,
            username: window.localStorage.getItem(CHAT_NAME_STORAGE_KEY) || ''
        });
        if (!response.ok) {
            showToast('Não foi possível remover o texto da lista.');
            return;
        }
        await getSongList();
        await getSongFolders();
        showToast('Texto removido da lista com sucesso.');
    });

    document.getElementById('save-text').addEventListener('click', async () => {
        const content = textInput.value.trim();
        if (!content) return;
        const titleParts = content.split('\n\n')[0].split('\n');
        const payload = {
            title: titleParts[0],
            author: titleParts.length === 2 ? titleParts[1] : 'Artista desconhecido',
            category: 'songs',
            content,
            username: window.localStorage.getItem(CHAT_NAME_STORAGE_KEY) || ''
        };
        const response = await saveMedia(payload);
        if (!response.ok) {
            showToast('Não foi possível salvar o texto.');
            return;
        }
        await getSongList();
        showToast('Texto salvo com sucesso!');
    });

    document.getElementById('set-aux-text').addEventListener('click', async () => {
        await setAuxContent(textInput.value);
        showToast('Texto auxiliar exibido.');
    });

    document.getElementById('clean-aux-text').addEventListener('click', async () => {
        await setAuxContent('');
        showToast('Texto auxiliar limpo.');
    });

    // Search songs modal
    const searchModal = document.getElementById('modal-search-songs');
    const searchInput = document.getElementById('buscar-musicas');
    const folderSelect = document.getElementById('folder-options');

    document.getElementById('open-modal-procurar').addEventListener('click', async () => {
        searchModal.hidden = false;
        searchInput.value = '';
        await loadSongListFromFolder();
        await loadSongCatalog();
        searchInput.focus();
    });

    document.getElementById('close-modal-procurar').addEventListener('click', () => {
        searchModal.hidden = true;
    });

    searchModal.addEventListener('click', (e) => {
        if (e.target === searchModal) searchModal.hidden = true;
    });

    folderSelect.addEventListener('change', loadSongListFromFolder);
    searchInput.addEventListener('input', searchSongs);
    document.getElementById('carregar-lista-pasta').addEventListener('click', loadSongListFromFolder);

    window.addEventListener('presenter:refresh-songs', () => getSongList());
    window.addEventListener('presenter:load-song-by-name', async (event) => {
        const songName = event.detail.songName;
        try {
            textInput.value = await loadTextFromBackend(songName);
            showToast(`${event.detail.username} carregou ${songName}`);
        } catch {
            showToast(`Não foi possível carregar ${songName}.`);
        }
    });

    // Initial load
    const lastText = window.localStorage.getItem('lastText');
    if (lastText) {
        textInput.value = lastText;
        createBlocks(lastText);
    }
    getSongList();
    getSongFolders();
    fetchLiveState().then(syncLiveState).catch(() => {});

    return {
        clearSelection: removeBlockSelectedClass,
        syncLiveState
    };
}
