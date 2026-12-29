import { clearMainContent, fetchCurrentContent, withBasePath } from '../images/client.js';
import { fetchLiveState } from '../songs/client.js';
import { initializeChat } from '../songs/chat.js';
import { initSongsTab } from './songs-tab.js';
import { initBibleTab } from './bible-tab.js';
import { initMediaTab } from './media-tab.js';

const VALID_TABS = ['songs', 'bible', 'media'];
let activeTab = 'songs';
let toastTimeout = null;

function showToast(message, duration = 3000) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.style.display = 'block';
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
        toast.style.display = 'none';
    }, duration);
}

function switchTab(tabName) {
    if (!VALID_TABS.includes(tabName)) tabName = 'songs';
    activeTab = tabName;

    document.querySelectorAll('.navbar-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-view').forEach(panel => {
        panel.classList.toggle('active', panel.id === `tab-view-${tabName}`);
    });

    if (window.location.hash !== `#${tabName}`) {
        history.replaceState(null, '', `#${tabName}`);
    }
}

function updateGlobalLiveIndicator(mainContent) {
    const pill = document.getElementById('live-status-pill');
    const text = document.getElementById('live-status-text');
    if (!pill || !text) return;

    if (!mainContent || !mainContent.content) {
        pill.classList.remove('is-live');
        text.textContent = 'Telão Livre';
        return;
    }

    pill.classList.add('is-live');
    if (mainContent.type === 'VIDEO') {
        text.textContent = `NO AR: ${mainContent.content}`;
    } else if (mainContent.type === 'IMAGE') {
        text.textContent = `NO AR: ${mainContent.content}`;
    } else if (mainContent.contentId && mainContent.contentId.startsWith('bible ')) {
        text.textContent = `NO AR: ${mainContent.contentId.replace('bible ', '')}`;
    } else {
        const firstLine = mainContent.content
            .split('\n')
            .find(line => line.trim() && !line.startsWith('meta:')) || 'Texto';
        text.textContent = `NO AR: ${firstLine.trim()}`;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    // Prefix base path links if served under /presenter
    ['navbar-home-link', 'navbar-live-link'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            const href = el.getAttribute('href');
            if (href && href.startsWith('/') && !href.startsWith('/presenter')) {
                el.setAttribute('href', withBasePath(href));
            }
        }
    });

    // Team Chat
    initializeChat();
    window.addEventListener('presenter:new-chat-message', event => {
        showToast(`Nova mensagem de ${event.detail.username}`);
    });

    // Tab navigation
    document.querySelectorAll('.navbar-tab').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    const initialHash = window.location.hash.replace('#', '');
    if (VALID_TABS.includes(initialHash)) {
        switchTab(initialHash);
    }

    let songsApi;
    let bibleApi;
    let mediaApi;

    async function syncCurrentContent() {
        try {
            const [current, liveState] = await Promise.all([
                fetchCurrentContent(),
                fetchLiveState().catch(() => null)
            ]);
            updateGlobalLiveIndicator(current);
            mediaApi?.syncLiveContent(current);
            if (liveState) {
                songsApi?.syncLiveState(liveState);
                mediaApi?.syncLiveState(liveState);
            }
        } catch {
            // ignore transient polling errors
        }
    }

    async function clearAllScreens() {
        songsApi?.clearSelection();
        bibleApi?.clearSelection();
        mediaApi?.resetPlayback();
        await clearMainContent();
        showToast('⏹ Telão limpo.');
        await syncCurrentContent();
    }

    songsApi = initSongsTab({
        showToast,
        isTabActive: () => activeTab === 'songs',
        onContentChanged: syncCurrentContent,
        onClearAll: clearAllScreens
    });

    bibleApi = initBibleTab({
        showToast,
        onContentChanged: syncCurrentContent,
        onClearAll: clearAllScreens
    });

    mediaApi = initMediaTab({
        showToast,
        onContentChanged: syncCurrentContent,
        onClearAll: clearAllScreens
    });

    document.getElementById('global-clear-main').addEventListener('click', clearAllScreens);

    syncCurrentContent();
    setInterval(syncCurrentContent, 2000);
});
