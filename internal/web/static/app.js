/**
 * TeleDrive — Google Drive-Inspired Frontend Engine
 * Zero-Build, Vanilla JS, Fast No-Auth VPS API Integration
 */

// --- Global State ---
let currentFolderId = null;
let currentFolderPath = [];
let cachedFolders = [];
let cachedFiles = [];
let allFoldersCache = [];
let currentView = localStorage.getItem("teledrive_view") || "grid";
let currentSort = { field: "name", order: "asc" };
let currentTab = "drive";
let currentStatusFilter = "all"; // "all" | "pending" | "done"
let searchDebounceTimer = null;
let activeSearchQuery = "";
let selectedItems = new Map(); // "type:id" -> { id, type, name, item }
let lastSelectedKey = null;
let draggedItem = null; // { id, type }
let detailsOpen = localStorage.getItem("teledrive_details") === "true";

// Upload Manager State
let uploadQueue = [];
let isUploading = false;
let activeUploadController = null;
let isDrawerMinimized = false;
let batchConflictPolicy = null;
let conflictResolver = null;

// --- Crisp Lucide SVG Icons ---
const ICONS = {
    folder: `<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>`,
    file: `<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/>`,
    "file-text": `<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="10" y1="9" x2="8" y2="9"/>`,
    film: `<rect width="20" height="20" x="2" y="2" rx="2.18" ry="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/>`,
    music: `<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>`,
    image: `<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>`,
    archive: `<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>`,
    download: `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>`,
    "share-2": `<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>`,
    "trash-2": `<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>`,
    edit: `<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>`,
    move: `<path d="M12 10v6"/><path d="m9 13 3-3 3 3"/><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>`,
    sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>`,
    moon: `<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>`,
    x: `<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`,
    check: `<polyline points="20 6 9 17 4 12"/>`,
    "check-circle": `<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>`,
    clock: `<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>`,
    "chevron-right": `<polyline points="9 18 15 12 9 6"/>`,
    "chevron-down": `<polyline points="6 9 12 15 18 9"/>`,
    "chevron-up": `<polyline points="18 15 12 9 6 15"/>`,
    "more-vertical": `<circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>`,
    copy: `<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>`,
    link: `<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>`,
    eye: `<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>`,
    "qr-code": `<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/>`,
    lock: `<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>`,
    database: `<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>`,
    "rotate-ccw": `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>`,
    terminal: `<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>`,
    "arrow-up": `<path d="m18 15-6-6-6 6"/>`,
    "arrow-down": `<path d="m6 9 6 6 6-6"/>`
};

function getIcon(name, extraClasses = "") {
    const path = ICONS[name] || ICONS.file;
    return `<svg class="icon ${extraClasses}" viewBox="0 0 24 24">${path}</svg>`;
}

// --- Initialization ---
document.addEventListener("DOMContentLoaded", () => {
    initTheme();
    setupGlobalDragAndDrop();
    setupFileInputs();
    setupSearch();
    setupMobileSidebar();
    setupGlobalDismiss();
    updateViewButtons();
    updateSortUI();
    applyDetailsPanelState();

    // Restore route from URL hash
    applyRouteFromHash();
    window.addEventListener("hashchange", applyRouteFromHash);

    loadStorageStats();
    loadTelegramStatus();
    checkSystemUpdate();
    setInterval(loadTelegramStatus, 20000);
});

// --- Theme Management (Honors OS Preference Properly) ---
function initTheme() {
    const saved = localStorage.getItem("teledrive_theme");
    const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = saved || (systemDark ? "dark" : "light");
    setTheme(theme, false);
}

function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    setTheme(current === "dark" ? "light" : "dark", true);
}

function setTheme(theme, persist = true) {
    document.documentElement.setAttribute("data-theme", theme);
    if (persist) localStorage.setItem("teledrive_theme", theme);
    const btn = document.getElementById("theme-toggle-btn");
    if (btn) {
        btn.innerHTML = theme === "dark" ? getIcon("sun") : getIcon("moon");
        btn.setAttribute("title", `Switch to ${theme === "dark" ? "light" : "dark"} mode`);
    }
}

// --- URL Hash Routing ---
function updateUrlHash() {
    let target = `#${currentTab}`;
    if (currentTab === "drive" && currentFolderId) {
        target = `#drive/${currentFolderId}`;
    }
    if (window.location.hash !== target) {
        history.pushState(null, "", target);
    }
}

async function applyRouteFromHash() {
    const raw = (window.location.hash || "#drive").replace(/^#/, "");
    const parts = raw.split("/");
    const tab = ["drive", "shares", "snapshots", "trash"].includes(parts[0]) ? parts[0] : "drive";

    if (tab === "drive") {
        const fid = parts[1] || null;
        if (fid !== currentFolderId) {
            currentFolderId = fid;
            await rebuildBreadcrumbPath(fid);
        }
    }
    switchTab(tab, false);
}

async function rebuildBreadcrumbPath(folderId) {
    if (!folderId) {
        currentFolderPath = [];
        return;
    }
    try {
        const res = await fetch("/api/folders?all=true");
        if (!res.ok) return;
        const all = (await res.json()) || [];
        allFoldersCache = all;
        const byId = new Map(all.map(f => [f.id, f]));
        const trail = [];
        let curr = byId.get(folderId);
        let guard = 0;
        while (curr && guard < 64) {
            trail.unshift({ id: curr.id, name: curr.name });
            curr = curr.parent_id ? byId.get(curr.parent_id) : null;
            guard++;
        }
        currentFolderPath = trail;
    } catch (_) {
        currentFolderPath = [];
    }
}

// --- Toast Snackbar ---
function showToast(message, type = "info", duration = 3500) {
    let container = document.getElementById("toast-container");
    if (!container) {
        container = document.createElement("div");
        container.id = "toast-container";
        container.className = "toast-container";
        document.body.appendChild(container);
    }
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.innerHTML = `
        <div class="toast-content">${escapeHtml(message)}</div>
        <button class="btn-icon btn-icon-sm" style="color: inherit;" onclick="this.parentElement.remove()">${getIcon("x", "icon-xs")}</button>
    `;
    container.appendChild(toast);
    setTimeout(() => {
        if (toast.parentElement) toast.remove();
    }, duration);
}

// --- "+ New" Dropdown & Global Dismiss ---
function toggleNewMenu(e) {
    if (e) e.stopPropagation();
    closeContextMenu();
    const dd = document.getElementById("new-dropdown");
    if (dd) dd.classList.toggle("open");
}

function closeNewMenu() {
    const dd = document.getElementById("new-dropdown");
    if (dd) dd.classList.remove("open");
}

function setupGlobalDismiss() {
    document.addEventListener("click", (e) => {
        const dd = document.getElementById("new-dropdown");
        const btn = document.getElementById("btn-new-menu");
        if (dd && dd.classList.contains("open") && !dd.contains(e.target) && !btn.contains(e.target)) {
            dd.classList.remove("open");
        }
        const ctxMenu = document.getElementById("context-menu");
        if (ctxMenu && ctxMenu.classList.contains("open") && !ctxMenu.contains(e.target)) {
            ctxMenu.classList.remove("open");
        }
    });

    const scrollArea = document.getElementById("drive-scroll-area");
    if (scrollArea) {
        scrollArea.addEventListener("click", (e) => {
            if (e.target === scrollArea || e.target.id === "grid-view-container" || e.target.id === "folders-grid" || e.target.id === "files-grid") {
                deselectAll();
            }
        });
    }
}

// --- Tab Navigation ---
function switchTab(tab, pushHash = true) {
    currentTab = tab;
    closeNewMenu();
    closeContextMenu();
    deselectAll();
    closeMobileSidebar();

    document.querySelectorAll(".nav-link").forEach(el => el.classList.remove("active"));
    const navEl = document.getElementById(`nav-${tab}`);
    if (navEl) navEl.classList.add("active");

    const containers = {
        drive: document.getElementById("drive-content-container"),
        shares: document.getElementById("shares-content-container"),
        snapshots: document.getElementById("snapshots-content-container"),
        trash: document.getElementById("trash-content-container")
    };
    Object.entries(containers).forEach(([key, el]) => {
        if (el) el.style.display = key === tab ? "flex" : "none";
    });

    if (pushHash) updateUrlHash();

    if (tab === "drive") loadDriveContent();
    else if (tab === "shares") loadSharesContent();
    else if (tab === "snapshots") loadSnapshotsContent();
    else if (tab === "trash") loadTrashContent();
}

// --- Storage Stats ---
async function loadStorageStats() {
    try {
        const res = await fetch("/api/stats");
        if (!res.ok) return;
        const st = await res.json();
        const title = document.getElementById("storage-summary-title");
        const meta = document.getElementById("storage-summary-meta");
        const trashBadge = document.getElementById("trash-count-badge");

        if (title) title.innerText = `${formatSize(st.total_bytes || 0)} used`;
        if (meta) meta.innerText = `${st.total_files || 0} files · ${st.pending_count || 0} pending · ${st.done_count || 0} done`;
        if (trashBadge) {
            const tc = st.trash_count || 0;
            trashBadge.innerText = tc;
            trashBadge.style.display = tc > 0 ? "inline-block" : "none";
        }
    } catch (_) {}
}

// --- Drive Content Loading ---
async function loadDriveContent() {
    const loader = document.getElementById("drive-loading");
    if (loader) loader.style.display = "block";

    try {
        if (activeSearchQuery || currentStatusFilter !== "all") {
            const params = new URLSearchParams();
            if (activeSearchQuery) params.set("search", activeSearchQuery);
            if (currentStatusFilter !== "all") params.set("status", currentStatusFilter);
            const res = await fetch(`/api/files?${params.toString()}`);
            if (!res.ok) throw new Error("Failed to fetch files");
            cachedFolders = [];
            cachedFiles = (await res.json()) || [];

            const banner = document.getElementById("search-banner");
            const bannerText = document.getElementById("search-banner-text");
            if (banner && bannerText) {
                const filterParts = [];
                if (activeSearchQuery) filterParts.push(`matching "${activeSearchQuery}"`);
                if (currentStatusFilter !== "all") filterParts.push(`status: ${currentStatusFilter}`);
                bannerText.innerText = `Showing ${cachedFiles.length} file${cachedFiles.length === 1 ? "" : "s"} (${filterParts.join(", ")})`;
                banner.style.display = "flex";
            }
        } else {
            const banner = document.getElementById("search-banner");
            if (banner) banner.style.display = "none";

            const folderParam = currentFolderId ? `?folder_id=${encodeURIComponent(currentFolderId)}` : "";
            const [foldersRes, filesRes] = await Promise.all([
                fetch(`/api/folders${folderParam}`),
                fetch(`/api/files${folderParam}`)
            ]);
            if (!foldersRes.ok || !filesRes.ok) throw new Error("Failed to load drive contents");
            cachedFolders = (await foldersRes.json()) || [];
            cachedFiles = (await filesRes.json()) || [];
        }

        renderBreadcrumbs();
        renderActiveView();
        loadStorageStats();
    } catch (err) {
        showToast("Error loading files: " + err.message, "error");
    } finally {
        if (loader) loader.style.display = "none";
    }
}

// --- Status Filter Chips ---
function setStatusFilter(status) {
    currentStatusFilter = status;
    ["all", "pending", "done"].forEach(s => {
        const chip = document.getElementById(`chip-status-${s}`);
        if (chip) chip.classList.toggle("active", s === status);
    });
    deselectAll();
    loadDriveContent();
}

// --- Breadcrumbs ---
function renderBreadcrumbs() {
    const el = document.getElementById("breadcrumbs");
    if (!el) return;

    if (activeSearchQuery) {
        el.innerHTML = `
            <span class="breadcrumb-item" onclick="clearSearch()">My Drive</span>
            <span class="breadcrumb-sep">${getIcon("chevron-right", "icon-sm")}</span>
            <span class="breadcrumb-item active">Search results</span>
        `;
        return;
    }

    let html = `
        <span class="breadcrumb-item ${currentFolderId === null ? "active" : ""}"
              onclick="navigateTo(null, 'My Drive')"
              ondragover="handleDragOver(event)" ondragleave="handleDragLeave(event)" ondrop="handleDropOnTarget(event, null)">
            My Drive
        </span>
    `;

    currentFolderPath.forEach((crumb, idx) => {
        const isLast = idx === currentFolderPath.length - 1;
        html += `<span class="breadcrumb-sep">${getIcon("chevron-right", "icon-sm")}</span>`;
        html += `
            <span class="breadcrumb-item ${isLast ? "active" : ""}"
                  ${isLast ? "" : `onclick="navigateTo('${escapeHtml(crumb.id)}', '${escapeAttr(crumb.name)}')"`}
                  ondragover="handleDragOver(event)" ondragleave="handleDragLeave(event)" ondrop="handleDropOnTarget(event, '${escapeHtml(crumb.id)}')">
                ${escapeHtml(crumb.name)}
            </span>
        `;
    });

    el.innerHTML = html;
}

function navigateTo(folderId, folderName) {
    deselectAll();
    if (folderId === null) {
        currentFolderId = null;
        currentFolderPath = [];
    } else {
        const idx = currentFolderPath.findIndex(f => f.id === folderId);
        if (idx >= 0) {
            currentFolderPath = currentFolderPath.slice(0, idx + 1);
        } else {
            currentFolderPath.push({ id: folderId, name: folderName || "Folder" });
        }
        currentFolderId = folderId;
    }
    if (activeSearchQuery) clearSearch(false);
    if (currentStatusFilter !== "all") {
        currentStatusFilter = "all";
        ["all", "pending", "done"].forEach(s => {
            const chip = document.getElementById(`chip-status-${s}`);
            if (chip) chip.classList.toggle("active", s === "all");
        });
    }
    updateUrlHash();
    loadDriveContent();
}

// --- View Mode & Sorting ---
function setViewMode(mode) {
    currentView = mode;
    localStorage.setItem("teledrive_view", mode);
    updateViewButtons();
    renderActiveView();
}

function updateViewButtons() {
    const gridBtn = document.getElementById("btn-view-grid");
    const listBtn = document.getElementById("btn-view-list");
    if (gridBtn) gridBtn.classList.toggle("active", currentView === "grid");
    if (listBtn) listBtn.classList.toggle("active", currentView === "list");
}

function setSort(field) {
    if (currentSort.field === field) {
        currentSort.order = currentSort.order === "asc" ? "desc" : "asc";
    } else {
        currentSort.field = field;
        currentSort.order = "asc";
    }
    updateSortUI();
    renderActiveView();
}

function setSortField(field) {
    currentSort.field = field;
    updateSortUI();
    renderActiveView();
}

function toggleSortOrder() {
    currentSort.order = currentSort.order === "asc" ? "desc" : "asc";
    updateSortUI();
    renderActiveView();
}

function updateSortUI() {
    const sel = document.getElementById("sort-field-select");
    const btn = document.getElementById("sort-dir-btn");
    if (sel) sel.value = currentSort.field;
    if (btn) btn.innerHTML = getIcon(currentSort.order === "asc" ? "arrow-up" : "arrow-down", "icon-sm");
}

function sortItems(items, field, order) {
    return items.sort((a, b) => {
        if (field === "name") {
            const va = (a.name || "").toLowerCase();
            const vb = (b.name || "").toLowerCase();
            return order === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
        }
        if (field === "size") {
            const va = a.size || 0;
            const vb = b.size || 0;
            return order === "asc" ? va - vb : vb - va;
        }
        if (field === "date") {
            const va = new Date(a.updated_at || a.created_at || 0).getTime();
            const vb = new Date(b.updated_at || b.created_at || 0).getTime();
            return order === "asc" ? va - vb : vb - va;
        }
        return 0;
    });
}

function renderActiveView() {
    const folders = sortItems([...cachedFolders], currentSort.field, currentSort.order);
    const files = sortItems([...cachedFiles], currentSort.field, currentSort.order);
    const emptyState = document.getElementById("empty-drive-state");
    const gridContainer = document.getElementById("grid-view-container");
    const listContainer = document.getElementById("list-view-container");

    if (folders.length === 0 && files.length === 0) {
        if (gridContainer) gridContainer.style.display = "none";
        if (listContainer) listContainer.style.display = "none";
        if (emptyState) emptyState.style.display = "flex";
        updateSelectionUI();
        return;
    }
    if (emptyState) emptyState.style.display = "none";

    if (currentView === "grid") {
        if (gridContainer) gridContainer.style.display = "block";
        if (listContainer) listContainer.style.display = "none";
        renderFoldersGrid(folders);
        renderFilesGrid(files);
    } else {
        if (gridContainer) gridContainer.style.display = "none";
        if (listContainer) listContainer.style.display = "block";
        renderTableList(folders, files);
    }
    updateSelectionUI();
}

// --- Grid Rendering (Google Drive Style) ---
function renderFoldersGrid(folders) {
    const section = document.getElementById("folders-section");
    const grid = document.getElementById("folders-grid");
    if (!section || !grid) return;

    if (folders.length === 0) {
        section.style.display = "none";
        return;
    }
    section.style.display = "block";

    grid.innerHTML = folders.map(f => {
        const checked = isSelected("folder", f.id);
        return `
            <div class="folder-tile ${checked ? "selected" : ""}" data-id="${f.id}" data-type="folder"
                 draggable="true"
                 ondragstart="handleDragStart(event, '${f.id}', 'folder')"
                 ondragend="handleDragEnd(event)"
                 ondragover="handleDragOver(event)"
                 ondragleave="handleDragLeave(event)"
                 ondrop="handleDropOnTarget(event, '${f.id}')"
                 onclick="handleItemClick(event, 'folder', '${f.id}')"
                 ondblclick="navigateTo('${f.id}', '${escapeAttr(f.name)}')"
                 oncontextmenu="openItemContextMenu(event, 'folder', '${f.id}')">
                <span class="cat-folder">${getIcon("folder")}</span>
                <span class="folder-tile-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
                <button class="btn-icon btn-icon-sm" title="More actions" onclick="event.stopPropagation(); openItemContextMenu(event, 'folder', '${f.id}', this)">
                    ${getIcon("more-vertical", "icon-sm")}
                </button>
            </div>
        `;
    }).join("");
}

const MAX_INLINE_THUMB_BYTES = 8 * 1024 * 1024;

function handleCardThumbError(imgEl, fileId) {
    if (!imgEl || !imgEl.parentElement) return;
    const f = cachedFiles.find(x => x.id === fileId);
    const ft = f ? getFileCategory(f.mime_type, f.name) : { category: "image", icon: "image" };
    const ext = f ? getFileExt(f.name) : "";
    imgEl.parentElement.innerHTML = `<span class="cat-${ft.category}">${getIcon(ft.icon, "icon-xl")}</span>${ext ? `<span class="file-ext-pill">${escapeHtml(ext)}</span>` : ""}`;
}

function renderFilesGrid(files) {
    const section = document.getElementById("files-section");
    const grid = document.getElementById("files-grid");
    if (!section || !grid) return;

    if (files.length === 0) {
        section.style.display = "none";
        return;
    }
    section.style.display = "block";

    grid.innerHTML = files.map(f => {
        const ft = getFileCategory(f.mime_type, f.name);
        const checked = isSelected("file", f.id);
        const status = f.status === "done" ? "done" : "pending";
        const ext = getFileExt(f.name);
        const fallbackThumb = `<span class="cat-${ft.category}">${getIcon(ft.icon, "icon-xl")}</span>${ext ? `<span class="file-ext-pill">${escapeHtml(ext)}</span>` : ""}`;
        const canInlineThumb = ft.category === "image" && !isHeicFile(f) && (f.size || 0) > 0 && (f.size || 0) <= MAX_INLINE_THUMB_BYTES;
        const thumbHtml = canInlineThumb
            ? `<img src="/api/files/${encodeURIComponent(f.id)}/stream" loading="lazy" decoding="async" alt="${escapeHtml(f.name)}" onerror="handleCardThumbError(this, '${f.id}')">`
            : fallbackThumb;

        return `
            <div class="file-card ${checked ? "selected" : ""}" data-id="${f.id}" data-type="file"
                 draggable="true"
                 ondragstart="handleDragStart(event, '${f.id}', 'file')"
                 ondragend="handleDragEnd(event)"
                 onclick="handleItemClick(event, 'file', '${f.id}')"
                 ondblclick="openPreviewById('${f.id}')"
                 oncontextmenu="openItemContextMenu(event, 'file', '${f.id}')">
                <div class="file-card-header">
                    <span class="cat-${ft.category}">${getIcon(ft.icon, "icon-sm")}</span>
                    <span class="file-card-title" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
                    <button class="btn-icon btn-icon-sm" title="More actions" onclick="event.stopPropagation(); openItemContextMenu(event, 'file', '${f.id}', this)">
                        ${getIcon("more-vertical", "icon-sm")}
                    </button>
                </div>
                <div class="file-card-thumb">${thumbHtml}</div>
                <div class="file-card-footer">
                    <span class="tabular-nums">${formatSize(f.size)}</span>
                    <button class="status-pill ${status}" onclick="event.stopPropagation(); toggleFileStatus('${f.id}', '${status}')" title="Click to toggle pending / done">
                        ${status === "done" ? "Done" : "Pending"}
                    </button>
                </div>
            </div>
        `;
    }).join("");
}

// --- List View Rendering ---
function renderTableList(folders, files) {
    const tbody = document.getElementById("table-body");
    if (!tbody) return;

    let html = "";

    folders.forEach(f => {
        const checked = isSelected("folder", f.id);
        html += `
            <tr class="${checked ? "selected" : ""}" data-id="${f.id}" data-type="folder"
                draggable="true"
                ondragstart="handleDragStart(event, '${f.id}', 'folder')"
                ondragend="handleDragEnd(event)"
                ondragover="handleDragOver(event)"
                ondragleave="handleDragLeave(event)"
                ondrop="handleDropOnTarget(event, '${f.id}')"
                onclick="handleItemClick(event, 'folder', '${f.id}')"
                ondblclick="navigateTo('${f.id}', '${escapeAttr(f.name)}')"
                oncontextmenu="openItemContextMenu(event, 'folder', '${f.id}')">
                <td style="text-align: center;" onclick="event.stopPropagation(); toggleSelectItem('folder', '${f.id}', event)">
                    <div class="item-checkbox ${checked ? "checked" : ""}"></div>
                </td>
                <td>
                    <div class="table-name-cell">
                        <span class="cat-folder">${getIcon("folder")}</span>
                        <span class="table-name-text" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
                    </div>
                </td>
                <td style="color: var(--text-muted);">&mdash;</td>
                <td class="hide-mobile" style="color: var(--text-muted);">&mdash;</td>
                <td class="hide-mobile tabular-nums" style="color: var(--text-muted);">${formatDate(f.updated_at || f.created_at)}</td>
                <td onclick="event.stopPropagation()">
                    <div class="row-actions">
                        <button class="btn-icon btn-icon-sm" title="Open" onclick="navigateTo('${f.id}', '${escapeAttr(f.name)}')">${getIcon("chevron-right", "icon-sm")}</button>
                        <button class="btn-icon btn-icon-sm" title="Share" onclick="openShareModal('${f.id}', '${escapeAttr(f.name)}', 'folder')">${getIcon("share-2", "icon-sm")}</button>
                        <button class="btn-icon btn-icon-sm" title="More actions" onclick="openItemContextMenu(event, 'folder', '${f.id}', this)">${getIcon("more-vertical", "icon-sm")}</button>
                    </div>
                </td>
            </tr>
        `;
    });

    files.forEach(f => {
        const ft = getFileCategory(f.mime_type, f.name);
        const checked = isSelected("file", f.id);
        const status = f.status === "done" ? "done" : "pending";
        const showPath = (activeSearchQuery || currentStatusFilter !== "all") && f.path && f.path !== f.name;
        html += `
            <tr class="${checked ? "selected" : ""}" data-id="${f.id}" data-type="file"
                draggable="true"
                ondragstart="handleDragStart(event, '${f.id}', 'file')"
                ondragend="handleDragEnd(event)"
                onclick="handleItemClick(event, 'file', '${f.id}')"
                ondblclick="openPreviewById('${f.id}')"
                oncontextmenu="openItemContextMenu(event, 'file', '${f.id}')">
                <td style="text-align: center;" onclick="event.stopPropagation(); toggleSelectItem('file', '${f.id}', event)">
                    <div class="item-checkbox ${checked ? "checked" : ""}"></div>
                </td>
                <td>
                    <div class="table-name-cell">
                        <span class="cat-${ft.category}">${getIcon(ft.icon)}</span>
                        <div style="min-width: 0;">
                            <div class="table-name-text" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
                            ${showPath ? `<div class="table-path-sub">${escapeHtml(f.path)}</div>` : ""}
                        </div>
                    </div>
                </td>
                <td onclick="event.stopPropagation()">
                    <button class="status-pill ${status}" onclick="toggleFileStatus('${f.id}', '${status}')" title="Click to toggle pending / done">
                        ${status === "done" ? "Done" : "Pending"}
                    </button>
                </td>
                <td class="hide-mobile tabular-nums" style="color: var(--text-secondary);">${formatSize(f.size)}</td>
                <td class="hide-mobile tabular-nums" style="color: var(--text-muted);">${formatDate(f.updated_at || f.created_at)}</td>
                <td onclick="event.stopPropagation()">
                    <div class="row-actions">
                        <button class="btn-icon btn-icon-sm" title="Download" onclick="downloadFile('${f.id}')">${getIcon("download", "icon-sm")}</button>
                        <button class="btn-icon btn-icon-sm" title="Copy raw URL" onclick="copyRawUrl('${f.id}')">${getIcon("link", "icon-sm")}</button>
                        <button class="btn-icon btn-icon-sm" title="Share" onclick="openShareModal('${f.id}', '${escapeAttr(f.name)}', 'file')">${getIcon("share-2", "icon-sm")}</button>
                        <button class="btn-icon btn-icon-sm" title="More actions" onclick="openItemContextMenu(event, 'file', '${f.id}', this)">${getIcon("more-vertical", "icon-sm")}</button>
                    </div>
                </td>
            </tr>
        `;
    });

    tbody.innerHTML = html;
}

// --- Selection & Click Handling (Google Drive Semantics) ---
function findCachedItem(type, id) {
    return type === "folder"
        ? cachedFolders.find(x => x.id === id)
        : cachedFiles.find(x => x.id === id);
}

function handleItemClick(e, type, id) {
    closeContextMenu();
    closeNewMenu();
    const key = `${type}:${id}`;
    const item = findCachedItem(type, id);
    if (!item) return;

    if (e.metaKey || e.ctrlKey) {
        if (selectedItems.has(key)) selectedItems.delete(key);
        else selectedItems.set(key, { id, type, name: item.name, item });
    } else if (e.shiftKey && lastSelectedKey) {
        const allKeys = [
            ...cachedFolders.map(f => ({ key: `folder:${f.id}`, id: f.id, type: "folder", name: f.name, item: f })),
            ...cachedFiles.map(f => ({ key: `file:${f.id}`, id: f.id, type: "file", name: f.name, item: f }))
        ];
        const a = allKeys.findIndex(x => x.key === lastSelectedKey);
        const b = allKeys.findIndex(x => x.key === key);
        if (a >= 0 && b >= 0) {
            const [start, end] = a < b ? [a, b] : [b, a];
            selectedItems.clear();
            for (let i = start; i <= end; i++) {
                selectedItems.set(allKeys[i].key, allKeys[i]);
            }
        }
    } else {
        selectedItems.clear();
        selectedItems.set(key, { id, type, name: item.name, item });
    }
    lastSelectedKey = key;
    updateSelectionUI();
    renderDetailsPanel();
}

function isSelected(type, id) {
    return selectedItems.has(`${type}:${id}`);
}

function toggleSelectItem(type, id, event) {
    if (event) event.stopPropagation();
    const key = `${type}:${id}`;
    if (selectedItems.has(key)) {
        selectedItems.delete(key);
    } else {
        const item = findCachedItem(type, id);
        if (item) selectedItems.set(key, { id, type, name: item.name, item });
    }
    lastSelectedKey = key;
    updateSelectionUI();
    renderDetailsPanel();
}

function selectAll() {
    cachedFolders.forEach(f => selectedItems.set(`folder:${f.id}`, { id: f.id, type: "folder", name: f.name, item: f }));
    cachedFiles.forEach(f => selectedItems.set(`file:${f.id}`, { id: f.id, type: "file", name: f.name, item: f }));
    updateSelectionUI();
    renderDetailsPanel();
}

function deselectAll() {
    selectedItems.clear();
    lastSelectedKey = null;
    updateSelectionUI();
    renderDetailsPanel();
}

function toggleSelectAll(event) {
    if (event) event.stopPropagation();
    const total = cachedFolders.length + cachedFiles.length;
    if (total === 0) return;
    if (selectedItems.size === total) deselectAll();
    else selectAll();
}

function updateSelectionUI() {
    document.querySelectorAll("[data-id][data-type]").forEach(el => {
        const id = el.getAttribute("data-id");
        const type = el.getAttribute("data-type");
        const checked = isSelected(type, id);
        el.classList.toggle("selected", checked);
        const cb = el.querySelector(".item-checkbox");
        if (cb && !cb.id) cb.classList.toggle("checked", checked);
    });

    const total = cachedFolders.length + cachedFiles.length;
    const allCb = document.getElementById("select-all-checkbox");
    if (allCb) allCb.classList.toggle("checked", total > 0 && selectedItems.size === total);

    const selBar = document.getElementById("selection-bar");
    const filterBar = document.getElementById("filter-sort-bar");
    const countEl = document.getElementById("bulk-selected-count");
    if (countEl) countEl.innerText = selectedItems.size;
    if (selBar && filterBar) {
        const hasSel = selectedItems.size > 0;
        selBar.classList.toggle("visible", hasSel);
        filterBar.style.display = hasSel ? "none" : "flex";
    }
}

// --- Right-Click & Overflow Context Menu ---
function openItemContextMenu(e, type, id, anchorEl = null) {
    e.preventDefault();
    e.stopPropagation();
    closeNewMenu();

    const item = findCachedItem(type, id);
    if (!item) return;

    if (!isSelected(type, id)) {
        selectedItems.clear();
        selectedItems.set(`${type}:${id}`, { id, type, name: item.name, item });
        updateSelectionUI();
        renderDetailsPanel();
    }

    const menu = document.getElementById("context-menu");
    if (!menu) return;

    if (type === "folder") {
        menu.innerHTML = `
            <button class="menu-item" onclick="closeContextMenu(); navigateTo('${id}', '${escapeAttr(item.name)}')">${getIcon("folder", "icon-sm")}<span>Open folder</span></button>
            <button class="menu-item" onclick="closeContextMenu(); openShareModal('${id}', '${escapeAttr(item.name)}', 'folder')">${getIcon("share-2", "icon-sm")}<span>Share</span></button>
            <div class="menu-divider"></div>
            <button class="menu-item" onclick="closeContextMenu(); openMoveModal('${id}', 'folder', '${escapeAttr(item.name)}')">${getIcon("move", "icon-sm")}<span>Move to...</span></button>
            <button class="menu-item" onclick="closeContextMenu(); promptRenameFolder('${id}', '${escapeAttr(item.name)}')">${getIcon("edit", "icon-sm")}<span>Rename</span></button>
            <div class="menu-divider"></div>
            <button class="menu-item danger" onclick="closeContextMenu(); confirmDeleteFolder('${id}', '${escapeAttr(item.name)}')">${getIcon("trash-2", "icon-sm")}<span>Move to trash</span></button>
        `;
    } else {
        const status = item.status === "done" ? "done" : "pending";
        const nextStatus = status === "done" ? "pending" : "done";
        menu.innerHTML = `
            <button class="menu-item" onclick="closeContextMenu(); openPreviewById('${id}')">${getIcon("eye", "icon-sm")}<span>Preview</span></button>
            <button class="menu-item" onclick="closeContextMenu(); downloadFile('${id}')">${getIcon("download", "icon-sm")}<span>Download</span></button>
            <button class="menu-item" onclick="closeContextMenu(); copyRawUrl('${id}')">${getIcon("link", "icon-sm")}<span>Copy raw URL</span></button>
            <button class="menu-item" onclick="closeContextMenu(); toggleFileStatus('${id}', '${status}')">${getIcon(nextStatus === "done" ? "check-circle" : "clock", "icon-sm")}<span>Mark as ${nextStatus}</span></button>
            <div class="menu-divider"></div>
            <button class="menu-item" onclick="closeContextMenu(); openShareModal('${id}', '${escapeAttr(item.name)}', 'file')">${getIcon("share-2", "icon-sm")}<span>Share</span></button>
            <button class="menu-item" onclick="closeContextMenu(); openMoveModal('${id}', 'file', '${escapeAttr(item.name)}')">${getIcon("move", "icon-sm")}<span>Move to...</span></button>
            <button class="menu-item" onclick="closeContextMenu(); promptRenameFile('${id}', '${escapeAttr(item.name)}')">${getIcon("edit", "icon-sm")}<span>Rename</span></button>
            <div class="menu-divider"></div>
            <button class="menu-item danger" onclick="closeContextMenu(); confirmDeleteFile('${id}', '${escapeAttr(item.name)}')">${getIcon("trash-2", "icon-sm")}<span>Move to trash</span></button>
        `;
    }

    menu.classList.add("open");
    let x = e.clientX;
    let y = e.clientY;
    if (anchorEl) {
        const rect = anchorEl.getBoundingClientRect();
        x = rect.right - menu.offsetWidth;
        y = rect.bottom + 4;
    }
    const maxX = window.innerWidth - menu.offsetWidth - 12;
    const maxY = window.innerHeight - menu.offsetHeight - 12;
    menu.style.left = Math.max(8, Math.min(x, maxX)) + "px";
    menu.style.top = Math.max(8, Math.min(y, maxY)) + "px";
}

function closeContextMenu() {
    const menu = document.getElementById("context-menu");
    if (menu) menu.classList.remove("open");
}

// --- Collapsible Right Details Panel ---
function toggleDetailsPanel(forceState) {
    detailsOpen = typeof forceState === "boolean" ? forceState : !detailsOpen;
    localStorage.setItem("teledrive_details", detailsOpen ? "true" : "false");
    applyDetailsPanelState();
    if (detailsOpen) renderDetailsPanel();
}

function applyDetailsPanelState() {
    const panel = document.getElementById("details-panel");
    const btn = document.getElementById("btn-details-toggle");
    if (panel) panel.classList.toggle("open", detailsOpen);
    if (btn) btn.classList.toggle("active", detailsOpen);
}

function buildRawUrl(file) {
    const vPath = (file.path || file.name).split("/").map(encodeURIComponent).join("/");
    return `${window.location.origin}/raw/${vPath}`;
}

function renderDetailsPanel() {
    const titleEl = document.getElementById("details-title");
    const bodyEl = document.getElementById("details-body");
    if (!titleEl || !bodyEl) return;

    if (selectedItems.size === 0) {
        titleEl.innerText = "Details";
        bodyEl.innerHTML = `
            <div class="empty-state" style="padding: 40px 12px;">
                ${getIcon("folder", "icon-xl")}
                <p>Select a file or folder to inspect its details, direct raw URL, and VPS transfer status.</p>
            </div>`;
        return;
    }

    if (selectedItems.size > 1) {
        titleEl.innerText = `${selectedItems.size} items selected`;
        let totalSize = 0;
        selectedItems.forEach(s => { if (s.type === "file") totalSize += s.item.size || 0; });
        bodyEl.innerHTML = `
            <div class="details-kv">
                <div class="details-row"><span class="details-key">Selected</span><span class="details-val">${selectedItems.size} items</span></div>
                <div class="details-row"><span class="details-key">Combined size</span><span class="details-val tabular-nums">${formatSize(totalSize)}</span></div>
            </div>`;
        return;
    }

    const entry = Array.from(selectedItems.values())[0];
    const item = entry.item;
    titleEl.innerText = item.name;

    if (entry.type === "folder") {
        bodyEl.innerHTML = `
            <div class="details-preview">${getIcon("folder", "icon-xl")}</div>
            <div class="details-kv">
                <div class="details-row"><span class="details-key">Type</span><span class="details-val">Folder</span></div>
                <div class="details-row"><span class="details-key">Modified</span><span class="details-val tabular-nums">${formatDateTime(item.updated_at || item.created_at)}</span></div>
                <div class="details-row"><span class="details-key">ID</span><span class="details-val" style="font-family: var(--font-mono); font-size: 12px;">${escapeHtml(item.id)}</span></div>
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                <button class="btn btn-primary btn-sm" onclick="navigateTo('${item.id}', '${escapeAttr(item.name)}')">Open</button>
                <button class="btn btn-secondary btn-sm" onclick="openShareModal('${item.id}', '${escapeAttr(item.name)}', 'folder')">Share</button>
            </div>
        `;
        return;
    }

    const ft = getFileCategory(item.mime_type, item.name);
    const status = item.status === "done" ? "done" : "pending";
    const rawUrl = buildRawUrl(item);
    const curlCmd = `curl -C - -O "${rawUrl}"`;
    const canDetailsPreview = ft.category === "image" && !isHeicFile(item) && (item.size || 0) > 0 && (item.size || 0) <= MAX_INLINE_THUMB_BYTES;
    const previewHtml = canDetailsPreview
        ? `<img src="/api/files/${encodeURIComponent(item.id)}/stream" loading="lazy" alt="${escapeHtml(item.name)}" onerror="handleCardThumbError(this, '${item.id}')">`
        : `<span class="cat-${ft.category}">${getIcon(ft.icon, "icon-xl")}</span>`;

    bodyEl.innerHTML = `
        <div class="details-preview">${previewHtml}</div>
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
            <span class="details-key">VPS Status</span>
            <button class="status-pill ${status}" onclick="toggleFileStatus('${item.id}', '${status}')" title="Click to toggle">
                ${status === "done" ? "Done" : "Pending"}
            </button>
        </div>
        <div class="details-kv">
            <div class="details-row">
                <span class="details-key">Direct No-Auth Raw URL</span>
                <div class="code-copy-box">
                    <span title="${escapeHtml(rawUrl)}">${escapeHtml(rawUrl)}</span>
                    <button class="btn-icon btn-icon-sm" onclick="copyToClipboard('${escapeAttr(rawUrl)}')" title="Copy raw URL">${getIcon("copy", "icon-xs")}</button>
                </div>
            </div>
            <div class="details-row">
                <span class="details-key">VPS Download Command</span>
                <div class="code-copy-box">
                    <span title="${escapeHtml(curlCmd)}">${escapeHtml(curlCmd)}</span>
                    <button class="btn-icon btn-icon-sm" onclick="copyToClipboard('${escapeAttr(curlCmd)}')" title="Copy curl command">${getIcon("copy", "icon-xs")}</button>
                </div>
            </div>
            <div class="details-row"><span class="details-key">Path</span><span class="details-val" style="font-family: var(--font-mono); font-size: 12px;">/${escapeHtml(item.path || item.name)}</span></div>
            <div class="details-row"><span class="details-key">Size</span><span class="details-val tabular-nums">${formatSize(item.size)}</span></div>
            <div class="details-row"><span class="details-key">Type</span><span class="details-val">${escapeHtml(item.mime_type || "application/octet-stream")}</span></div>
            <div class="details-row"><span class="details-key">Encryption</span><span class="details-val">${item.is_encrypted ? "AES-CTR Zero-Knowledge" : "Standard"}</span></div>
            <div class="details-row"><span class="details-key">Modified</span><span class="details-val tabular-nums">${formatDateTime(item.updated_at || item.created_at)}</span></div>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button class="btn btn-primary btn-sm" onclick="downloadFile('${item.id}')">Download</button>
            <button class="btn btn-secondary btn-sm" onclick="openShareModal('${item.id}', '${escapeAttr(item.name)}', 'file')">Share</button>
        </div>
    `;
}

// --- File Status Toggle (Pending <-> Done) ---
async function toggleFileStatus(fileId, currentStatus) {
    const nextStatus = currentStatus === "done" ? "pending" : "done";
    try {
        const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/status`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: nextStatus })
        });
        if (!res.ok) throw new Error("Failed to update status");
        const f = cachedFiles.find(x => x.id === fileId);
        if (f) f.status = nextStatus;
        if (selectedItems.has(`file:${fileId}`)) {
            selectedItems.get(`file:${fileId}`).item.status = nextStatus;
        }
        renderActiveView();
        renderDetailsPanel();
        loadStorageStats();
        showToast(`Marked as ${nextStatus}`, "success");
    } catch (err) {
        showToast(err.message, "error");
    }
}

async function batchSetStatus(status) {
    const fileIds = Array.from(selectedItems.values()).filter(x => x.type === "file").map(x => x.id);
    if (fileIds.length === 0) {
        showToast("Select at least one file to update status", "info");
        return;
    }
    try {
        await Promise.all(fileIds.map(id =>
            fetch(`/api/files/${encodeURIComponent(id)}/status`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status })
            })
        ));
        showToast(`Marked ${fileIds.length} file(s) as ${status}`, "success");
        await loadDriveContent();
    } catch (err) {
        showToast("Status update failed: " + err.message, "error");
    }
}

function copyRawUrl(fileId) {
    const f = cachedFiles.find(x => x.id === fileId);
    if (!f) return;
    copyToClipboard(buildRawUrl(f));
}

// --- Search ---
function setupSearch() {
    const input = document.getElementById("search-box");
    const clearBtn = document.getElementById("search-clear-btn");
    if (!input) return;

    input.addEventListener("input", (e) => {
        const q = e.target.value.trim();
        if (clearBtn) clearBtn.style.display = q ? "inline-flex" : "none";
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
            if (currentTab !== "drive") switchTab("drive");
            activeSearchQuery = q;
            loadDriveContent();
        }, 220);
    });
}

function clearSearch(reload = true) {
    const input = document.getElementById("search-box");
    const clearBtn = document.getElementById("search-clear-btn");
    if (input) input.value = "";
    if (clearBtn) clearBtn.style.display = "none";
    activeSearchQuery = "";
    if (currentStatusFilter !== "all") {
        currentStatusFilter = "all";
        ["all", "pending", "done"].forEach(s => {
            const chip = document.getElementById(`chip-status-${s}`);
            if (chip) chip.classList.toggle("active", s === "all");
        });
    }
    if (reload) loadDriveContent();
}

// --- Full-Window Drag & Drop Upload Overlay ---
let windowDragDepth = 0;

function setupGlobalDragAndDrop() {
    const overlay = document.getElementById("drop-overlay");
    const label = document.getElementById("drop-overlay-label");

    window.addEventListener("dragenter", (e) => {
        if (draggedItem || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
        e.preventDefault();
        windowDragDepth++;
        if (overlay) {
            const folderLabel = currentFolderPath.length > 0 ? currentFolderPath[currentFolderPath.length - 1].name : "My Drive";
            if (label) label.innerText = `Drop files or folders to upload to "${folderLabel}"`;
            overlay.classList.add("visible");
        }
    });

    window.addEventListener("dragover", (e) => {
        if (draggedItem || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
        e.preventDefault();
    });

    window.addEventListener("dragleave", (e) => {
        if (draggedItem) return;
        windowDragDepth = Math.max(0, windowDragDepth - 1);
        if (windowDragDepth === 0 && overlay) {
            overlay.classList.remove("visible");
        }
    });

    window.addEventListener("drop", async (e) => {
        if (draggedItem) return;
        const hasFiles = e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
        if (!hasFiles) return;
        e.preventDefault();
        windowDragDepth = 0;
        if (overlay) overlay.classList.remove("visible");

        if (currentTab !== "drive") switchTab("drive");
        const scanned = await scanDataTransfer(e.dataTransfer);
        if (scanned.length > 0) handleQueueItems(scanned);
    });
}

function setupFileInputs() {
    const fileInput = document.getElementById("file-input");
    const folderInput = document.getElementById("folder-input");
    if (fileInput) {
        fileInput.addEventListener("change", (e) => {
            if (e.target.files.length > 0) {
                if (currentTab !== "drive") switchTab("drive");
                handleQueueItems(Array.from(e.target.files).map(f => ({ file: f, path: f.name })));
                fileInput.value = "";
            }
        });
    }
    if (folderInput) {
        folderInput.addEventListener("change", (e) => {
            if (e.target.files.length > 0) {
                if (currentTab !== "drive") switchTab("drive");
                handleQueueItems(Array.from(e.target.files).map(f => ({ file: f, path: f.webkitRelativePath || f.name })));
                folderInput.value = "";
            }
        });
    }
}

async function scanDataTransfer(dataTransfer) {
    const items = dataTransfer.items;
    if (!items || items.length === 0) {
        return Array.from(dataTransfer.files || []).map(f => ({ file: f, path: f.name }));
    }
    const fileEntries = [];
    async function traverseEntry(entry, currentPath = "") {
        if (!entry) return;
        if (entry.isFile) {
            return new Promise((resolve) => {
                entry.file((file) => {
                    fileEntries.push({ file, path: (currentPath ? currentPath + "/" : "") + file.name });
                    resolve();
                }, () => resolve());
            });
        } else if (entry.isDirectory) {
            const reader = entry.createReader();
            const readBatch = () => new Promise(resolve => reader.readEntries(resolve, () => resolve([])));
            const nextPath = currentPath ? currentPath + "/" + entry.name : entry.name;
            let entries = await readBatch();
            while (entries && entries.length > 0) {
                for (const child of entries) await traverseEntry(child, nextPath);
                entries = await readBatch();
            }
        }
    }
    const tasks = [];
    for (let i = 0; i < items.length; i++) {
        const entry = items[i].webkitGetAsEntry ? items[i].webkitGetAsEntry() : null;
        if (entry) tasks.push(traverseEntry(entry));
        else if (items[i].kind === "file") {
            const f = items[i].getAsFile();
            if (f) fileEntries.push({ file: f, path: f.name });
        }
    }
    await Promise.all(tasks);
    return fileEntries;
}

// --- Upload Conflict Resolution & Fixed Recursive Folder Path ---
function askConflictResolution(fileName) {
    if (batchConflictPolicy) return Promise.resolve(batchConflictPolicy);
    return new Promise((resolve) => {
        const modal = document.getElementById("conflict-modal");
        const msg = document.getElementById("conflict-message");
        const applyAll = document.getElementById("conflict-apply-all");
        if (applyAll) applyAll.checked = false;
        if (msg) msg.innerText = `"${fileName}" already exists in this folder. How would you like to proceed?`;
        if (modal) modal.style.display = "flex";
        conflictResolver = (choice) => {
            if (modal) modal.style.display = "none";
            if (applyAll && applyAll.checked) batchConflictPolicy = choice;
            resolve(choice);
        };
    });
}

function resolveConflict(choice) {
    if (conflictResolver) {
        const fn = conflictResolver;
        conflictResolver = null;
        fn(choice);
    }
}

function generateUniqueFileName(name, existingNames) {
    const extIdx = name.lastIndexOf(".");
    const base = extIdx > 0 ? name.substring(0, extIdx) : name;
    const ext = extIdx > 0 ? name.substring(extIdx) : "";
    let counter = 1;
    let candidate = `${base} (${counter})${ext}`;
    while (existingNames.includes(candidate)) {
        counter++;
        candidate = `${base} (${counter})${ext}`;
    }
    return candidate;
}

async function ensureFolderPath(dirSegments, rootParentId, cache) {
    let currentParent = rootParentId;
    for (const dirName of dirSegments) {
        const cacheKey = (currentParent || "root") + "::" + dirName;
        if (cache.has(cacheKey)) {
            currentParent = cache.get(cacheKey);
            continue;
        }
        // Fixed: backend reads folder_id query param
        const url = currentParent ? `/api/folders?folder_id=${encodeURIComponent(currentParent)}` : `/api/folders`;
        const res = await fetch(url);
        let folderId = null;
        if (res.ok) {
            const list = (await res.json()) || [];
            const found = list.find(f => f.name === dirName);
            if (found) folderId = found.id;
        }
        if (!folderId) {
            const createRes = await fetch("/api/folders", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: dirName, parent_id: currentParent })
            });
            if (!createRes.ok) throw new Error(`Could not create folder "${dirName}"`);
            const created = await createRes.json();
            folderId = created.id;
        }
        cache.set(cacheKey, folderId);
        currentParent = folderId;
    }
    return currentParent;
}

async function handleQueueItems(items) {
    if (!items || items.length === 0) return;
    batchConflictPolicy = null;

    const drawer = document.getElementById("upload-drawer");
    if (drawer) drawer.style.display = "block";

    const folderCache = new Map();
    const baseFolderId = currentFolderId;
    const filesInFolderCache = new Map();

    async function getFilesInFolder(fId) {
        const key = fId || "root";
        if (filesInFolderCache.has(key)) return filesInFolderCache.get(key);
        try {
            const url = fId ? `/api/files?folder_id=${encodeURIComponent(fId)}` : `/api/files`;
            const res = await fetch(url);
            if (res.ok) {
                const list = (await res.json()) || [];
                filesInFolderCache.set(key, list);
                return list;
            }
        } catch (_) {}
        return [];
    }

    for (const item of items) {
        const fullPath = item.path.replace(/^\/+/, "");
        const segments = fullPath.split("/").filter(Boolean);
        const fileName = segments.pop() || item.file.name;
        const dirSegments = segments;

        let targetFolderId = baseFolderId;
        if (dirSegments.length > 0) {
            try {
                targetFolderId = await ensureFolderPath(dirSegments, baseFolderId, folderCache);
            } catch (err) {
                showToast(`Folder error for ${fullPath}: ${err.message}`, "error");
                continue;
            }
        }

        const existingFiles = await getFilesInFolder(targetFolderId);
        const existingFile = existingFiles.find(f => f.name === fileName);
        let finalFileName = fileName;
        let replaceFileId = null;

        if (existingFile) {
            const action = await askConflictResolution(fileName);
            if (action === "skip") continue;
            if (action === "keep_both") finalFileName = generateUniqueFileName(fileName, existingFiles.map(f => f.name));
            if (action === "replace") replaceFileId = existingFile.id;
        }

        const queueItem = {
            id: "upl_" + Math.random().toString(36).substring(2, 9),
            file: item.file,
            targetFolderId,
            fileName: finalFileName,
            replaceFileId,
            status: "queued",
            progress: 0,
            detail: "Waiting...",
            speedText: "",
            error: null
        };
        uploadQueue.push(queueItem);
        existingFiles.push({ name: finalFileName, id: queueItem.id });
        renderUploadDrawer();
    }

    renderUploadDrawer();
    processNextUpload();
}

async function processNextUpload() {
    if (isUploading) return;
    const currentItem = uploadQueue.find(item => item.status === "queued");
    if (!currentItem) return;

    isUploading = true;
    activeUploadController = new AbortController();
    const signal = activeUploadController.signal;

    currentItem.status = "uploading";
    currentItem.error = null;
    currentItem.progress = 0;
    currentItem.detail = "Initializing...";
    renderUploadDrawer();

    const file = currentItem.file;
    const uploadName = currentItem.fileName || file.name;
    const uploadFolderId = currentItem.targetFolderId !== undefined ? currentItem.targetFolderId : currentFolderId;
    const startTime = Date.now();

    try {
        const initRes = await fetch("/api/upload/init", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({
                name: uploadName,
                size: file.size,
                mime_type: file.type || "application/octet-stream",
                folder_id: uploadFolderId
            })
        });
        if (!initRes.ok) throw new Error(await initRes.text() || "Upload init failed");
        const session = await initRes.json();
        const chunkSize = session.chunk_size || 5 * 1024 * 1024;
        const totalChunks = file.size > 0 ? Math.ceil(file.size / chunkSize) : 0;

        for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
            if (signal.aborted) throw new Error("Canceled");
            const start = chunkIdx * chunkSize;
            const end = Math.min(file.size, start + chunkSize);
            const chunkBlob = file.slice(start, end);

            currentItem.detail = `Chunk ${chunkIdx + 1}/${totalChunks}`;
            renderUploadDrawer();

            let attempt = 0;
            const maxAttempts = 4;
            let chunkOk = false;
            let lastErrText = "";

            while (attempt < maxAttempts && !chunkOk) {
                if (signal.aborted) throw new Error("Canceled");
                const formData = new FormData();
                formData.append("session_id", session.id);
                formData.append("chunk_index", chunkIdx);
                formData.append("chunk", chunkBlob);
                try {
                    const chunkRes = await fetch("/api/upload/chunk", { method: "POST", body: formData, signal });
                    if (chunkRes.ok) {
                        chunkOk = true;
                    } else {
                        lastErrText = await chunkRes.text();
                        attempt++;
                        if (attempt < maxAttempts) {
                            const waitMs = Math.min(8000, 1000 * Math.pow(2, attempt - 1));
                            currentItem.detail = `Retrying chunk ${chunkIdx + 1} (${attempt}/${maxAttempts})...`;
                            renderUploadDrawer();
                            await sleep(waitMs, signal);
                        }
                    }
                } catch (e) {
                    if (e.name === "AbortError" || signal.aborted) throw new Error("Canceled");
                    lastErrText = e.message;
                    attempt++;
                    if (attempt < maxAttempts) {
                        const waitMs = Math.min(8000, 1000 * Math.pow(2, attempt - 1));
                        currentItem.detail = `Network retry ${attempt}/${maxAttempts}...`;
                        renderUploadDrawer();
                        await sleep(waitMs, signal);
                    }
                }
            }
            if (!chunkOk) throw new Error(lastErrText || `Chunk ${chunkIdx + 1} failed`);

            const elapsedSec = Math.max(0.2, (Date.now() - startTime) / 1000);
            const speedBps = end / elapsedSec;
            const remainSec = speedBps > 0 ? Math.max(0, (file.size - end) / speedBps) : 0;
            currentItem.progress = file.size > 0 ? Math.round((end / file.size) * 100) : 100;
            currentItem.speedText = `${formatSize(speedBps)}/s · ${formatEta(remainSec)}`;
            renderUploadDrawer();
        }

        currentItem.detail = "Finalizing in Telegram vault...";
        currentItem.speedText = "";
        renderUploadDrawer();

        const completeRes = await fetch("/api/upload/complete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({ session_id: session.id })
        });
        if (!completeRes.ok) throw new Error(await completeRes.text() || "Commit failed");

        if (currentItem.replaceFileId) {
            try { await fetch(`/api/files/${encodeURIComponent(currentItem.replaceFileId)}`, { method: "DELETE" }); } catch (_) {}
        }

        currentItem.status = "completed";
        currentItem.progress = 100;
        currentItem.detail = "Uploaded";
        showToast(`Uploaded "${uploadName}"`, "success");
        if (currentTab === "drive") loadDriveContent();
        else loadStorageStats();
    } catch (err) {
        if (err.message === "Canceled" || signal.aborted) {
            currentItem.status = "canceled";
            currentItem.detail = "Canceled";
            currentItem.speedText = "";
        } else {
            currentItem.status = "failed";
            currentItem.error = err.message;
            currentItem.detail = err.message;
            currentItem.speedText = "";
            showToast(`Upload failed: ${uploadName}`, "error");
        }
    } finally {
        activeUploadController = null;
        isUploading = false;
        renderUploadDrawer();
        processNextUpload();
    }
}

function cancelUpload(id) {
    const item = uploadQueue.find(x => x.id === id);
    if (!item) return;
    if (item.status === "uploading" && activeUploadController) {
        activeUploadController.abort();
    } else if (item.status === "queued") {
        item.status = "canceled";
        item.detail = "Canceled";
        renderUploadDrawer();
    }
}

function retryUpload(id) {
    const item = uploadQueue.find(x => x.id === id);
    if (!item) return;
    item.status = "queued";
    item.progress = 0;
    item.error = null;
    item.detail = "Queued";
    renderUploadDrawer();
    processNextUpload();
}

function renderUploadDrawer() {
    const drawer = document.getElementById("upload-drawer");
    const headerTitle = document.getElementById("upload-drawer-title-text");
    const body = document.getElementById("upload-drawer-items");
    if (!drawer || !body) return;

    if (uploadQueue.length === 0) {
        drawer.style.display = "none";
        return;
    }
    drawer.style.display = "block";

    const activeCount = uploadQueue.filter(i => i.status === "uploading" || i.status === "queued").length;
    const completedCount = uploadQueue.filter(i => i.status === "completed").length;
    if (headerTitle) {
        headerTitle.innerText = activeCount > 0
            ? `Uploading ${activeCount} item${activeCount === 1 ? "" : "s"}`
            : `${completedCount} of ${uploadQueue.length} uploads complete`;
    }

    body.innerHTML = uploadQueue.map(item => `
        <div class="upload-item">
            <div class="upload-item-top">
                <span class="upload-item-name" title="${escapeHtml(item.fileName)}">${escapeHtml(item.fileName)}</span>
                <div style="display: flex; align-items: center; gap: 4px;">
                    ${item.status === "uploading" || item.status === "queued"
                        ? `<button class="btn-icon btn-icon-sm" onclick="cancelUpload('${item.id}')" title="Cancel">${getIcon("x", "icon-xs")}</button>`
                        : ""}
                    ${item.status === "failed" || item.status === "canceled"
                        ? `<button class="btn btn-ghost btn-sm" style="padding: 2px 8px; font-size: 11.5px;" onclick="retryUpload('${item.id}')">Retry</button>`
                        : ""}
                    ${item.status === "completed" ? `<span style="color: var(--success);">${getIcon("check", "icon-sm")}</span>` : ""}
                </div>
            </div>
            <div class="progress-track">
                <div class="progress-fill ${item.status === "completed" ? "success" : item.status === "failed" ? "error" : ""}" style="width: ${item.progress}%;"></div>
            </div>
            <div class="upload-item-meta">
                <span style="${item.status === "failed" ? "color: var(--danger);" : ""}" title="${escapeHtml(item.detail || "")}">${escapeHtml(item.detail || "")}</span>
                <span class="tabular-nums">${escapeHtml(item.speedText || (item.status === "uploading" ? item.progress + "%" : ""))}</span>
            </div>
        </div>
    `).join("");
}

function toggleUploadDrawer() {
    const drawer = document.getElementById("upload-drawer");
    if (!drawer) return;
    isDrawerMinimized = !isDrawerMinimized;
    drawer.classList.toggle("minimized", isDrawerMinimized);
    const minIcon = document.getElementById("drawer-min-icon");
    if (minIcon) minIcon.innerHTML = getIcon(isDrawerMinimized ? "chevron-up" : "chevron-down", "icon-sm");
}

function closeUploadDrawer() {
    const hasActive = uploadQueue.some(i => i.status === "uploading" || i.status === "queued");
    if (hasActive) {
        toggleUploadDrawer();
        return;
    }
    uploadQueue = [];
    const drawer = document.getElementById("upload-drawer");
    if (drawer) drawer.style.display = "none";
}

// --- Virtual Trash Tab ---
async function loadTrashContent() {
    try {
        const res = await fetch("/api/trash");
        if (!res.ok) throw new Error("Failed to load trash");
        const data = await res.json();
        const folders = data.folders || [];
        const files = data.files || [];

        const tbody = document.getElementById("trash-table-body");
        const emptyState = document.getElementById("empty-trash-state");
        const emptyBtn = document.getElementById("btn-empty-trash");

        const total = folders.length + files.length;
        if (emptyBtn) emptyBtn.style.display = total > 0 ? "inline-flex" : "none";

        if (total === 0) {
            if (emptyState) emptyState.style.display = "flex";
            if (tbody) tbody.innerHTML = "";
            loadStorageStats();
            return;
        }
        if (emptyState) emptyState.style.display = "none";
        if (!tbody) return;

        let rows = "";
        folders.forEach(f => {
            rows += `
                <tr>
                    <td>
                        <div class="table-name-cell">
                            <span class="cat-folder">${getIcon("folder")}</span>
                            <span class="table-name-text">${escapeHtml(f.name)}</span>
                        </div>
                    </td>
                    <td class="hide-mobile" style="color: var(--text-muted);">&mdash;</td>
                    <td class="hide-mobile tabular-nums" style="color: var(--text-muted);">${formatDateTime(f.deleted_at)}</td>
                    <td style="text-align: right;">
                        <div class="row-actions always-visible">
                            <button class="btn btn-tonal btn-sm" onclick="restoreTrashItem('folder', '${f.id}', '${escapeAttr(f.name)}')">Restore</button>
                            <button class="btn btn-ghost btn-sm" style="color: var(--danger);" onclick="confirmHardDeleteTrashItem('folder', '${f.id}', '${escapeAttr(f.name)}')">Delete forever</button>
                        </div>
                    </td>
                </tr>`;
        });

        files.forEach(f => {
            const ft = getFileCategory(f.mime_type, f.name);
            rows += `
                <tr>
                    <td>
                        <div class="table-name-cell">
                            <span class="cat-${ft.category}">${getIcon(ft.icon)}</span>
                            <span class="table-name-text">${escapeHtml(f.name)}</span>
                        </div>
                    </td>
                    <td class="hide-mobile tabular-nums" style="color: var(--text-secondary);">${formatSize(f.size)}</td>
                    <td class="hide-mobile tabular-nums" style="color: var(--text-muted);">${formatDateTime(f.deleted_at)}</td>
                    <td style="text-align: right;">
                        <div class="row-actions always-visible">
                            <button class="btn btn-tonal btn-sm" onclick="restoreTrashItem('file', '${f.id}', '${escapeAttr(f.name)}')">Restore</button>
                            <button class="btn btn-ghost btn-sm" style="color: var(--danger);" onclick="confirmHardDeleteTrashItem('file', '${f.id}', '${escapeAttr(f.name)}')">Delete forever</button>
                        </div>
                    </td>
                </tr>`;
        });
        tbody.innerHTML = rows;
        loadStorageStats();
    } catch (err) {
        showToast("Failed to load trash: " + err.message, "error");
    }
}

async function restoreTrashItem(type, id, name) {
    const endpoint = type === "folder" ? `/api/trash/folders/${id}/restore` : `/api/trash/files/${id}/restore`;
    try {
        const res = await fetch(endpoint, { method: "POST" });
        if (!res.ok) throw new Error("Restore failed");
        showToast(`Restored "${name}"`, "success");
        loadTrashContent();
    } catch (err) {
        showToast(err.message, "error");
    }
}

function confirmHardDeleteTrashItem(type, id, name) {
    showConfirmDialog({
        title: "Delete forever?",
        message: `"${name}" will be permanently deleted from SQLite and Telegram Storage Channel. This cannot be undone.`,
        confirmText: "Delete forever",
        danger: true,
        onConfirm: async () => {
            const endpoint = type === "folder" ? `/api/trash/folders/${id}` : `/api/trash/files/${id}`;
            try {
                const res = await fetch(endpoint, { method: "DELETE" });
                if (!res.ok) throw new Error("Permanent delete failed");
                showToast(`Permanently deleted "${name}"`, "success");
                loadTrashContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

function confirmEmptyTrash() {
    showConfirmDialog({
        title: "Empty trash?",
        message: "All items in trash will be permanently deleted from your database and Telegram Storage Channel. This cannot be undone.",
        confirmText: "Empty trash",
        danger: true,
        onConfirm: async () => {
            try {
                const res = await fetch("/api/trash", { method: "DELETE" });
                if (!res.ok) throw new Error("Failed to empty trash");
                showToast("Trash emptied", "success");
                loadTrashContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

// --- Shared Links Tab ---
async function loadSharesContent() {
    try {
        const res = await fetch("/api/shares");
        if (!res.ok) throw new Error("Failed to load share links");
        const shares = (await res.json()) || [];

        const tbody = document.getElementById("shares-table-body");
        const emptyState = document.getElementById("empty-shares-state");
        if (shares.length === 0) {
            if (emptyState) emptyState.style.display = "flex";
            if (tbody) tbody.innerHTML = "";
            return;
        }
        if (emptyState) emptyState.style.display = "none";
        if (!tbody) return;

        tbody.innerHTML = shares.map(s => {
            const shareUrl = `${window.location.origin}/s/${s.token}`;
            const isExpired = s.expires_at && new Date(s.expires_at) < new Date();
            const isFolder = s.type === "folder";
            const targetName = s.target_name || s.file_name;
            return `
                <tr>
                    <td>
                        <div class="table-name-cell">
                            <span>${getIcon(isFolder ? "folder" : "share-2")}</span>
                            <span class="table-name-text">${escapeHtml(targetName)}</span>
                        </div>
                    </td>
                    <td class="hide-mobile tabular-nums">${isFolder ? "&mdash;" : formatSize(s.file_size)}</td>
                    <td class="hide-mobile">${s.has_password ? "Password" : "Public"}</td>
                    <td class="hide-mobile tabular-nums" style="${isExpired ? "color: var(--danger);" : "color: var(--text-muted);"}">${s.expires_at ? formatDate(s.expires_at) : "Never"}</td>
                    <td class="hide-mobile tabular-nums">${s.download_count}</td>
                    <td style="text-align: right;">
                        <div class="row-actions always-visible">
                            <button class="btn btn-tonal btn-sm" onclick="copyToClipboard('${escapeAttr(shareUrl)}')">Copy</button>
                            <button class="btn btn-ghost btn-sm" onclick="openQrModal('${escapeAttr(shareUrl)}', '${escapeAttr(targetName)}')">QR</button>
                            <button class="btn-icon btn-icon-sm" style="color: var(--danger);" onclick="confirmRevokeShare('${s.id}', '${escapeAttr(targetName)}')" title="Revoke link">${getIcon("trash-2", "icon-sm")}</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join("");
    } catch (err) {
        showToast("Failed to load share links: " + err.message, "error");
    }
}

function confirmRevokeShare(id, name) {
    showConfirmDialog({
        title: "Revoke share link?",
        message: `Anyone using the public link for "${name}" will immediately lose access.`,
        confirmText: "Revoke",
        danger: true,
        onConfirm: async () => {
            try {
                const res = await fetch(`/api/shares/${id}`, { method: "DELETE" });
                if (!res.ok) throw new Error("Revoke failed");
                showToast("Share link revoked", "success");
                loadSharesContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

// --- Snapshots Tab ---
async function loadSnapshotsContent() {
    try {
        const res = await fetch("/api/snapshots");
        if (!res.ok) throw new Error(await res.text() || "Failed to load snapshots");
        const snapshots = (await res.json()) || [];

        const tbody = document.getElementById("snapshots-table-body");
        const emptyState = document.getElementById("empty-snapshots-state");
        if (snapshots.length === 0) {
            if (emptyState) emptyState.style.display = "flex";
            if (tbody) tbody.innerHTML = "";
            return;
        }
        if (emptyState) emptyState.style.display = "none";
        if (!tbody) return;

        tbody.innerHTML = snapshots.map(s => `
            <tr>
                <td>
                    <div class="table-name-cell">
                        <span>${getIcon("database")}</span>
                        <span class="table-name-text" style="font-family: var(--font-mono); font-size: 12.5px;">${escapeHtml(s.file_name)}</span>
                    </div>
                </td>
                <td class="hide-mobile tabular-nums">${formatSize(s.size)}</td>
                <td class="hide-mobile tabular-nums" style="font-family: var(--font-mono); color: var(--text-muted);">#${s.message_id}</td>
                <td class="hide-mobile tabular-nums" style="color: var(--text-muted);">${formatDateTime(s.created_at)}</td>
                <td class="hide-mobile">${s.is_pinned ? `<span class="status-pill done">Pinned</span>` : `<span class="status-pill pending">Archived</span>`}</td>
                <td style="text-align: right;">
                    <div class="row-actions always-visible">
                        <button class="btn btn-tonal btn-sm" onclick="confirmRestoreSnapshot(${s.message_id}, '${escapeAttr(s.file_name)}')">Restore</button>
                        <button class="btn-icon btn-icon-sm" onclick="downloadSnapshot(${s.message_id})" title="Download">${getIcon("download", "icon-sm")}</button>
                        <button class="btn-icon btn-icon-sm" style="color: var(--danger);" onclick="confirmDeleteSnapshot(${s.message_id}, '${escapeAttr(s.file_name)}')" title="Delete">${getIcon("trash-2", "icon-sm")}</button>
                    </div>
                </td>
            </tr>
        `).join("");
    } catch (err) {
        showToast("Snapshots error: " + err.message, "error");
    }
}

async function createSnapshotNow() {
    const btn = document.getElementById("btn-create-snapshot");
    const txt = document.getElementById("create-snapshot-text");
    if (btn) btn.disabled = true;
    if (txt) txt.innerText = "Creating...";
    try {
        const res = await fetch("/api/snapshots", { method: "POST" });
        if (!res.ok) throw new Error(await res.text() || "Snapshot failed");
        showToast("Snapshot created and uploaded", "success");
        await loadSnapshotsContent();
    } catch (err) {
        showToast("Snapshot error: " + err.message, "error");
    } finally {
        if (btn) btn.disabled = false;
        if (txt) txt.innerText = "Create snapshot";
    }
}

function confirmRestoreSnapshot(id, fileName) {
    showConfirmDialog({
        title: "Restore snapshot?",
        message: `Your current SQLite database will be replaced with "${fileName}". The page will reload automatically.`,
        confirmText: "Restore",
        danger: true,
        onConfirm: async () => {
            const overlay = document.getElementById("restore-overlay-modal");
            if (overlay) overlay.style.display = "flex";
            try {
                const res = await fetch(`/api/snapshots/${id}/restore`, { method: "POST" });
                if (!res.ok) throw new Error(await res.text() || "Restore failed");
                setTimeout(() => window.location.reload(), 1500);
            } catch (err) {
                if (overlay) overlay.style.display = "none";
                showToast("Restore failed: " + err.message, "error", 5000);
            }
        }
    });
}

function downloadSnapshot(id) {
    window.location.href = `/api/snapshots/${id}/download`;
}

function confirmDeleteSnapshot(id, fileName) {
    showConfirmDialog({
        title: "Delete snapshot?",
        message: `Remove snapshot "${fileName}" (#${id}) from Telegram Storage Channel?`,
        confirmText: "Delete",
        danger: true,
        onConfirm: async () => {
            try {
                const res = await fetch(`/api/snapshots/${id}`, { method: "DELETE" });
                if (!res.ok) throw new Error(await res.text() || "Delete failed");
                showToast("Snapshot deleted", "success");
                loadSnapshotsContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

function handleSnapshotFileSelect(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    event.target.value = "";
    showConfirmDialog({
        title: "Upload and restore backup?",
        message: `Replace your current database with "${file.name}"?`,
        confirmText: "Upload & restore",
        danger: true,
        onConfirm: async () => {
            const overlay = document.getElementById("restore-overlay-modal");
            if (overlay) overlay.style.display = "flex";
            const fd = new FormData();
            fd.append("snapshot", file);
            try {
                const res = await fetch("/api/snapshots/upload-restore", { method: "POST", body: fd });
                if (!res.ok) throw new Error(await res.text() || "Upload restore failed");
                setTimeout(() => window.location.reload(), 1500);
            } catch (err) {
                if (overlay) overlay.style.display = "none";
                showToast("Upload restore failed: " + err.message, "error", 5000);
            }
        }
    });
}

// --- Google Drive Full-Screen Lightbox Preview ---
let previewList = [];
let previewIndex = -1;
let previewZoom = 1;
let previewBlobUrl = null;
let heicLibPromise = null;

function isHeicFile(file) {
    const ext = getFileExt(file.name).toLowerCase();
    const mime = (file.mime_type || "").toLowerCase();
    return ext === "heic" || ext === "heif" || mime === "image/heic" || mime === "image/heif";
}

function loadHeic2Any() {
    if (window.heic2any) return Promise.resolve(window.heic2any);
    if (!heicLibPromise) {
        heicLibPromise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js";
            script.onload = () => window.heic2any ? resolve(window.heic2any) : reject(new Error("HEIC decoder failed to initialize"));
            script.onerror = () => reject(new Error("Could not load HEIC decoder (offline)"));
            document.head.appendChild(script);
        });
    }
    return heicLibPromise;
}

function openPreviewById(id) {
    previewList = sortItems([...cachedFiles], currentSort.field, currentSort.order);
    const idx = previewList.findIndex(x => x.id === id);
    if (idx < 0) return;
    previewIndex = idx;
    openPreview(previewList[previewIndex]);
}

function navigatePreview(delta) {
    if (previewList.length <= 1) return;
    const next = previewIndex + delta;
    if (next < 0 || next >= previewList.length) return;
    previewIndex = next;
    openPreview(previewList[previewIndex]);
}

function adjustPreviewZoom(delta) {
    previewZoom = Math.max(0.5, Math.min(3.0, +(previewZoom + delta).toFixed(2)));
    applyPreviewZoom();
}

function resetPreviewZoom() {
    previewZoom = 1;
    applyPreviewZoom();
}

function applyPreviewZoom() {
    const img = document.getElementById("lightbox-active-img");
    const label = document.getElementById("preview-zoom-label");
    if (img) img.style.transform = `scale(${previewZoom})`;
    if (label) label.innerText = `${Math.round(previewZoom * 100)}%`;
}

function revokePreviewBlob() {
    if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
        previewBlobUrl = null;
    }
}

let previewRequestSeq = 0;

async function renderHeicImage(streamUrl, file, container, reqId) {
    if (reqId !== previewRequestSeq) return;
    container.innerHTML = `<div style="color: #9aa0a6; font-size: 13.5px;">Decoding HEIC image...</div>`;
    try {
        const res = await fetch(streamUrl);
        if (reqId !== previewRequestSeq) return;
        if (!res.ok) throw new Error("Failed to fetch HEIC stream");
        const blob = await res.blob();
        const heic2any = await loadHeic2Any();
        const converted = await heic2any({ blob, toType: "image/jpeg", quality: 0.9 });
        if (reqId !== previewRequestSeq) return;
        const outBlob = Array.isArray(converted) ? converted[0] : converted;
        revokePreviewBlob();
        previewBlobUrl = URL.createObjectURL(outBlob);
        container.innerHTML = `<img id="lightbox-active-img" class="lightbox-img" src="${previewBlobUrl}" alt="${escapeHtml(file.name)}" ondblclick="adjustPreviewZoom(previewZoom > 1 ? -(previewZoom-1) : 0.75)">`;
        applyPreviewZoom();
    } catch (_) {
        if (reqId !== previewRequestSeq) return;
        container.innerHTML = `
            <div class="lightbox-fallback">
                ${getIcon("image", "icon-xl")}
                <h3 style="font-size: 16px; font-weight: 500;">HEIC preview unavailable</h3>
                <p style="font-size: 13px; color: #9aa0a6;">Your browser does not natively render HEIC and the client decoder could not be loaded.</p>
                <div style="display: flex; gap: 8px; margin-top: 6px;">
                    <button class="btn btn-secondary btn-sm" onclick="retryCurrentPreview()">Retry</button>
                    <button class="btn btn-primary btn-sm" onclick="downloadFile('${file.id}')">Download (${formatSize(file.size)})</button>
                </div>
            </div>`;
    }
}

function retryCurrentPreview() {
    if (previewIndex >= 0 && previewIndex < previewList.length) {
        openPreview(previewList[previewIndex], true);
    }
}

async function openPreview(file, forceReload = false) {
    const reqId = ++previewRequestSeq;
    revokePreviewBlob();
    previewZoom = 1;

    const modal = document.getElementById("preview-modal");
    const container = document.getElementById("preview-content");
    const title = document.getElementById("preview-title");
    const meta = document.getElementById("preview-meta");
    const typeIcon = document.getElementById("preview-type-icon");
    const statusPill = document.getElementById("preview-status-pill");
    const dlBtn = document.getElementById("preview-download-btn");
    const copyBtn = document.getElementById("preview-copy-raw-btn");
    const shareBtn = document.getElementById("preview-share-btn");
    const prevBtn = document.getElementById("preview-prev-btn");
    const nextBtn = document.getElementById("preview-next-btn");
    const counter = document.getElementById("preview-counter");
    const zoomGroup = document.getElementById("preview-zoom-group");

    if (!modal || !container || !title) return;

    const ft = getFileCategory(file.mime_type, file.name);
    const cat = ft.category;
    const status = file.status === "done" ? "done" : "pending";

    title.innerText = file.name;
    if (meta) meta.innerText = `${formatSize(file.size)} · ${file.mime_type || "application/octet-stream"}`;
    if (typeIcon) typeIcon.innerHTML = `<span class="cat-${cat}">${getIcon(ft.icon, "icon-sm")}</span>`;
    if (statusPill) {
        statusPill.style.display = "inline-flex";
        statusPill.className = `status-pill ${status}`;
        statusPill.innerText = status === "done" ? "Done" : "Pending";
        statusPill.onclick = async () => {
            await toggleFileStatus(file.id, file.status === "done" ? "done" : "pending");
            const updated = cachedFiles.find(x => x.id === file.id);
            if (updated) {
                file.status = updated.status;
                statusPill.className = `status-pill ${updated.status}`;
                statusPill.innerText = updated.status === "done" ? "Done" : "Pending";
            }
        };
    }

    if (dlBtn) dlBtn.onclick = () => downloadFile(file.id);
    if (copyBtn) copyBtn.onclick = () => copyToClipboard(buildRawUrl(file));
    if (shareBtn) shareBtn.onclick = () => openShareModal(file.id, file.name, "file");

    if (prevBtn) prevBtn.disabled = previewIndex <= 0;
    if (nextBtn) nextBtn.disabled = previewIndex < 0 || previewIndex >= previewList.length - 1;
    if (counter) counter.innerText = previewList.length > 0 ? `${previewIndex + 1} / ${previewList.length}` : "1 / 1";
    if (zoomGroup) zoomGroup.style.display = cat === "image" ? "flex" : "none";
    applyPreviewZoom();

    const cacheBust = forceReload ? `?retry=${Date.now()}` : "";
    const streamUrl = `/api/files/${encodeURIComponent(file.id)}/stream${cacheBust}`;
    modal.style.display = "flex";

    if (cat === "video") {
        container.innerHTML = `
            <video class="lightbox-video" src="${streamUrl}" controls autoplay playsinline preload="metadata">
                Your browser cannot play this video codec.
            </video>`;
        const vid = container.querySelector("video");
        if (vid) {
            vid.onerror = () => {
                if (reqId !== previewRequestSeq) return;
                container.innerHTML = `
                    <div class="lightbox-fallback">
                        ${getIcon("film", "icon-xl")}
                        <h3 style="font-size: 16px; font-weight: 500;">Video preview failed or codec unsupported</h3>
                        <p style="font-size: 13px; color: #9aa0a6;">Retry streaming, open the raw URL in VLC / IINA / mpv, or download the file.</p>
                        <div style="display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; justify-content: center;">
                            <button class="btn btn-secondary btn-sm" onclick="retryCurrentPreview()">Retry</button>
                            <button class="btn btn-secondary btn-sm" onclick="copyToClipboard('${escapeAttr(buildRawUrl(file))}')">Copy raw URL</button>
                            <button class="btn btn-primary btn-sm" onclick="downloadFile('${file.id}')">Download</button>
                        </div>
                    </div>`;
            };
        }
    } else if (cat === "audio") {
        const ext = getFileExt(file.name).toUpperCase() || "AUDIO";
        container.innerHTML = `
            <div class="lightbox-audio-card">
                <div class="lightbox-audio-disc">${getIcon("music", "icon-xl")}</div>
                <div style="width: 100%;">
                    <div style="font-size: 15px; font-weight: 500; color: #f1f3f4; word-break: break-word;">${escapeHtml(file.name)}</div>
                    <div style="font-size: 12px; color: #9aa0a6; margin-top: 4px;">${ext} &bull; ${formatSize(file.size)}</div>
                </div>
                <audio src="${streamUrl}" controls autoplay style="width: 100%;"></audio>
            </div>`;
        const aud = container.querySelector("audio");
        if (aud) {
            aud.onerror = () => {
                if (reqId !== previewRequestSeq) return;
                container.innerHTML = `
                    <div class="lightbox-fallback">
                        ${getIcon("music", "icon-xl")}
                        <h3 style="font-size: 16px; font-weight: 500;">Audio preview failed</h3>
                        <p style="font-size: 13px; color: #9aa0a6;">Could not load audio stream from Telegram.</p>
                        <div style="display: flex; gap: 8px; margin-top: 6px;">
                            <button class="btn btn-secondary btn-sm" onclick="retryCurrentPreview()">Retry</button>
                            <button class="btn btn-primary btn-sm" onclick="downloadFile('${file.id}')">Download</button>
                        </div>
                    </div>`;
            };
        }
    } else if (cat === "image") {
        if (isHeicFile(file)) {
            container.innerHTML = `<div style="color: #9aa0a6; font-size: 13.5px;">Loading HEIC image...</div>`;
            const probe = new Image();
            probe.onload = () => {
                if (reqId !== previewRequestSeq) return;
                container.innerHTML = `<img id="lightbox-active-img" class="lightbox-img" src="${streamUrl}" alt="${escapeHtml(file.name)}" ondblclick="adjustPreviewZoom(previewZoom > 1 ? -(previewZoom-1) : 0.75)">`;
                applyPreviewZoom();
            };
            probe.onerror = () => renderHeicImage(streamUrl, file, container, reqId);
            probe.src = streamUrl;
        } else {
            container.innerHTML = `<div id="lightbox-img-loading" style="color: #9aa0a6; font-size: 13.5px;">Loading image...</div>`;
            const img = new Image();
            img.id = "lightbox-active-img";
            img.className = "lightbox-img";
            img.alt = file.name;
            img.ondblclick = () => adjustPreviewZoom(previewZoom > 1 ? -(previewZoom - 1) : 0.75);
            img.onload = () => {
                if (reqId !== previewRequestSeq) return;
                container.innerHTML = "";
                container.appendChild(img);
                applyPreviewZoom();
            };
            img.onerror = () => {
                if (reqId !== previewRequestSeq) return;
                container.innerHTML = `
                    <div class="lightbox-fallback">
                        ${getIcon("image", "icon-xl")}
                        <h3 style="font-size: 16px; font-weight: 500;">Failed to load image preview</h3>
                        <p style="font-size: 13px; color: #9aa0a6;">Telegram stream may have timed out or reconnected. Try again or download directly.</p>
                        <div style="display: flex; gap: 8px; margin-top: 6px;">
                            <button class="btn btn-secondary btn-sm" onclick="retryCurrentPreview()">Retry</button>
                            <button class="btn btn-primary btn-sm" onclick="downloadFile('${file.id}')">Download (${formatSize(file.size)})</button>
                        </div>
                    </div>`;
            };
            img.src = streamUrl;
        }
    } else if (cat === "pdf") {
        container.innerHTML = `<iframe class="lightbox-pdf" src="${streamUrl}" title="${escapeHtml(file.name)}"></iframe>`;
    } else if (cat === "code") {
        container.innerHTML = `<pre class="lightbox-code-sheet">Loading document...</pre>`;
        try {
            const res = await fetch(streamUrl);
            if (reqId !== previewRequestSeq) return;
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const text = await res.text();
            if (reqId !== previewRequestSeq) return;
            container.innerHTML = `<pre class="lightbox-code-sheet">${escapeHtml(text.slice(0, 150000))}</pre>`;
        } catch (err) {
            if (reqId !== previewRequestSeq) return;
            container.innerHTML = `
                <div class="lightbox-fallback">
                    ${getIcon("file-text", "icon-xl")}
                    <h3 style="font-size: 16px; font-weight: 500;">Failed to load text preview</h3>
                    <p style="font-size: 13px; color: #9aa0a6;">${escapeHtml(err.message || "Stream error")}</p>
                    <div style="display: flex; gap: 8px; margin-top: 6px;">
                        <button class="btn btn-secondary btn-sm" onclick="retryCurrentPreview()">Retry</button>
                        <button class="btn btn-primary btn-sm" onclick="downloadFile('${file.id}')">Download</button>
                    </div>
                </div>`;
        }
    } else {
        container.innerHTML = `
            <div class="lightbox-fallback">
                ${getIcon("file", "icon-xl")}
                <h3 style="font-size: 16px; font-weight: 500;">No preview available</h3>
                <p style="font-size: 13px; color: #9aa0a6;">Download this file to view it on your device.</p>
                <button class="btn btn-primary btn-sm" onclick="downloadFile('${file.id}')">Download (${formatSize(file.size)})</button>
            </div>`;
    }
}

function closePreview() {
    previewRequestSeq++;
    revokePreviewBlob();
    const modal = document.getElementById("preview-modal");
    const container = document.getElementById("preview-content");
    if (container) container.innerHTML = "";
    if (modal) modal.style.display = "none";
}

// --- Share Modal ---
let activeShareTarget = null;

function openShareModal(id, name, type = "file") {
    activeShareTarget = { id, name, type };
    const modal = document.getElementById("share-modal");
    document.getElementById("share-file-name").innerText = `${type === "folder" ? "Folder" : "File"}: ${name}`;
    document.getElementById("share-result-box").style.display = "none";
    document.getElementById("share-password").value = "";
    document.getElementById("share-expiry").value = "0";
    document.getElementById("share-custom-date-group").style.display = "none";
    document.getElementById("share-custom-date").value = "";
    if (modal) modal.style.display = "flex";
}

function handleShareExpiryChange() {
    const val = document.getElementById("share-expiry").value;
    document.getElementById("share-custom-date-group").style.display = val === "custom" ? "flex" : "none";
}

function closeShareModal() {
    const modal = document.getElementById("share-modal");
    if (modal) modal.style.display = "none";
    activeShareTarget = null;
}

async function createShareLinkSubmit() {
    if (!activeShareTarget) return;
    const password = document.getElementById("share-password").value.trim();
    const expiryVal = document.getElementById("share-expiry").value;
    let expiryDays = null;
    let expiresAt = null;
    if (expiryVal === "custom") {
        expiresAt = document.getElementById("share-custom-date").value;
        if (!expiresAt) return showToast("Choose an expiration date", "error");
    } else if (parseInt(expiryVal, 10) > 0) {
        expiryDays = parseInt(expiryVal, 10);
    }

    const payload = { password: password || null, expiry_days: expiryDays, expires_at: expiresAt };
    if (activeShareTarget.type === "folder") payload.folder_id = activeShareTarget.id;
    else payload.file_id = activeShareTarget.id;

    try {
        const res = await fetch("/api/share", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error("Failed to create share link");
        const data = await res.json();
        const url = `${window.location.origin}/s/${data.token}`;
        document.getElementById("share-link-input").value = url;
        document.getElementById("share-result-box").style.display = "block";
        showToast("Share link created", "success");
    } catch (err) {
        showToast(err.message, "error");
    }
}

function copyShareLinkInput() {
    copyToClipboard(document.getElementById("share-link-input").value);
}

// --- Local Offline QR Modal ---
function openQrModal(url, title = "QR code") {
    const modal = document.getElementById("qr-modal");
    const titleEl = document.getElementById("qr-modal-title");
    const container = document.getElementById("qr-container");
    if (!modal || !container) return;
    if (titleEl) titleEl.innerText = title;
    const qrSrc = `/api/qr?data=${encodeURIComponent(url)}`;
    container.innerHTML = `
        <div style="background: #fff; padding: 14px; border-radius: var(--radius-md); display: inline-block;">
            <img src="${qrSrc}" width="210" height="210" alt="QR Code" style="display: block; image-rendering: pixelated;">
        </div>
        <p style="font-size: 11.5px; color: var(--text-muted); margin-top: 10px; word-break: break-all;">${escapeHtml(url)}</p>
    `;
    modal.style.display = "flex";
}

function closeQrModal() {
    const modal = document.getElementById("qr-modal");
    if (modal) modal.style.display = "none";
}

// --- Fast No-Auth VPS API Snippets Modal ---
let apiModalSnippets = [];

function copyApiSnippet(idx) {
    if (apiModalSnippets[idx]) copyToClipboard(apiModalSnippets[idx].code);
}

function openApiModal() {
    const modal = document.getElementById("api-modal");
    const body = document.getElementById("api-snippets-body");
    if (!modal || !body) return;
    const base = window.location.origin;

    apiModalSnippets = [
        {
            title: "1. Zero-buffering raw upload (curl -T)",
            code: `curl -T ./backup.tar.gz "${base}/raw/vps1/backup.tar.gz"`
        },
        {
            title: "2. Multipart upload with optional virtual path",
            code: `curl -X POST "${base}/api/v1/files" \\\n  -F "file=@./data.tar.gz" \\\n  -F "path=vps1/data.tar.gz"`
        },
        {
            title: "3. List pending files (search + filter)",
            code: `curl "${base}/api/v1/files?status=pending&q=vps1"`
        },
        {
            title: "4. Resumable download by virtual path (HTTP 206 Range)",
            code: `curl -C - -O "${base}/raw/vps1/backup.tar.gz"`
        },
        {
            title: "5. Mark file status done / pending",
            code: `curl -X PATCH "${base}/api/v1/files/<FILE_ID>/status" \\\n  -H "Content-Type: application/json" \\\n  -d '{"status":"done"}'`
        },
        {
            title: "6. Delete file (soft-delete or ?permanent=true)",
            code: `curl -X DELETE "${base}/raw/vps1/backup.tar.gz?permanent=true"`
        }
    ];

    body.innerHTML = apiModalSnippets.map((s, idx) => `
        <div class="api-snippet-block">
            <div class="api-snippet-head">
                <span>${escapeHtml(s.title)}</span>
                <button class="btn btn-ghost btn-sm" style="padding: 2px 8px; font-size: 11.5px;" onclick="copyApiSnippet(${idx})">Copy</button>
            </div>
            <pre class="api-snippet-code">${escapeHtml(s.code)}</pre>
        </div>
    `).join("");

    modal.style.display = "flex";
}

function closeApiModal() {
    const modal = document.getElementById("api-modal");
    if (modal) modal.style.display = "none";
}

// --- Full Nested Folder Tree Move Modal ---
let moveTargets = [];
let selectedDestinationFolderId = null;

async function openMoveModal(id, type, name) {
    moveTargets = [{ id, type, name }];
    document.getElementById("move-modal-title").innerText = `Move "${name}"`;
    selectedDestinationFolderId = null;
    await renderMoveFolderTree();
    document.getElementById("move-modal").style.display = "flex";
}

async function openBatchMoveModal() {
    if (selectedItems.size === 0) return;
    moveTargets = Array.from(selectedItems.values()).map(x => ({ id: x.id, type: x.type, name: x.name }));
    document.getElementById("move-modal-title").innerText = `Move ${moveTargets.length} item(s)`;
    selectedDestinationFolderId = null;
    await renderMoveFolderTree();
    document.getElementById("move-modal").style.display = "flex";
}

function closeMoveModal() {
    document.getElementById("move-modal").style.display = "none";
    moveTargets = [];
    selectedDestinationFolderId = null;
}

async function renderMoveFolderTree() {
    const container = document.getElementById("move-folder-tree");
    if (!container) return;
    container.innerHTML = `<div style="padding: 10px; color: var(--text-muted); font-size: 13px;">Loading folders...</div>`;

    try {
        const res = await fetch("/api/folders?all=true");
        const folders = (await res.json()) || [];

        const childrenMap = new Map();
        folders.forEach(f => {
            const p = f.parent_id || "__root__";
            if (!childrenMap.has(p)) childrenMap.set(p, []);
            childrenMap.get(p).push(f);
        });

        // Compute disabled folder IDs (moving folders + all their descendants)
        const disabledIds = new Set();
        const movingFolderIds = moveTargets.filter(t => t.type === "folder").map(t => t.id);
        function markDescendants(fid) {
            disabledIds.add(fid);
            (childrenMap.get(fid) || []).forEach(child => markDescendants(child.id));
        }
        movingFolderIds.forEach(markDescendants);

        let html = `
            <div class="tree-folder-node ${selectedDestinationFolderId === null ? "selected" : ""}" onclick="selectMoveDestination(null, this)">
                ${getIcon("folder", "icon-sm")}
                <span>My Drive</span>
            </div>
        `;

        function renderNodes(parentKey, depth) {
            const kids = (childrenMap.get(parentKey) || []).sort((a, b) => a.name.localeCompare(b.name));
            for (const f of kids) {
                const isDisabled = disabledIds.has(f.id);
                html += `
                    <div class="tree-folder-node ${isDisabled ? "disabled" : ""} ${selectedDestinationFolderId === f.id ? "selected" : ""}"
                         style="padding-left: ${10 + depth * 18}px;"
                         ${isDisabled ? "" : `onclick="selectMoveDestination('${f.id}', this)"`}>
                        ${getIcon("folder", "icon-sm")}
                        <span>${escapeHtml(f.name)}</span>
                    </div>
                `;
                renderNodes(f.id, depth + 1);
            }
        }
        renderNodes("__root__", 1);
        container.innerHTML = html;
    } catch (_) {
        container.innerHTML = `<div style="padding: 10px; color: var(--danger); font-size: 13px;">Failed to load folders</div>`;
    }
}

function selectMoveDestination(folderId, el) {
    selectedDestinationFolderId = folderId;
    document.querySelectorAll(".tree-folder-node").forEach(n => n.classList.remove("selected"));
    if (el) el.classList.add("selected");
}

async function confirmMoveDestination() {
    if (moveTargets.length === 0) return;
    const fileIds = moveTargets.filter(t => t.type === "file").map(t => t.id);
    const folderIds = moveTargets.filter(t => t.type === "folder").map(t => t.id);
    try {
        const res = await fetch("/api/batch/move", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ file_ids: fileIds, folder_ids: folderIds, target_folder_id: selectedDestinationFolderId })
        });
        if (!res.ok) throw new Error(await res.text() || "Move failed");
        closeMoveModal();
        deselectAll();
        await loadDriveContent();
        showToast("Moved successfully", "success");
    } catch (err) {
        showToast(err.message, "error");
    }
}

// --- Drag & Drop Internal Move ---
function handleDragStart(e, id, type) {
    draggedItem = { id, type };
    e.dataTransfer.setData("text/plain", `${type}:${id}`);
    e.dataTransfer.effectAllowed = "move";
    if (e.currentTarget) e.currentTarget.classList.add("dragging");
}

function handleDragEnd(e) {
    if (e.currentTarget) e.currentTarget.classList.remove("dragging");
    document.querySelectorAll(".drop-hover").forEach(el => el.classList.remove("drop-hover"));
    draggedItem = null;
}

function handleDragOver(e) {
    if (!draggedItem) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (e.currentTarget) e.currentTarget.classList.add("drop-hover");
}

function handleDragLeave(e) {
    if (e.currentTarget) e.currentTarget.classList.remove("drop-hover");
}

async function handleDropOnTarget(e, targetFolderId) {
    if (!draggedItem) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget) e.currentTarget.classList.remove("drop-hover");
    if (draggedItem.type === "folder" && draggedItem.id === targetFolderId) return;

    let fileIds = [];
    let folderIds = [];
    if (isSelected(draggedItem.type, draggedItem.id) && selectedItems.size > 1) {
        selectedItems.forEach(item => {
            if (item.type === "folder") folderIds.push(item.id);
            else fileIds.push(item.id);
        });
    } else {
        if (draggedItem.type === "folder") folderIds.push(draggedItem.id);
        else fileIds.push(draggedItem.id);
    }

    try {
        const res = await fetch("/api/batch/move", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ file_ids: fileIds, folder_ids: folderIds, target_folder_id: targetFolderId || null })
        });
        if (!res.ok) throw new Error(await res.text() || "Move failed");
        deselectAll();
        await loadDriveContent();
        showToast("Moved successfully", "success");
    } catch (err) {
        showToast(err.message, "error");
    }
}

// --- CRUD Dialogs & Actions ---
function showPromptDialog({ title, label, defaultValue = "", placeholder = "", confirmText = "Save", onConfirm }) {
    const modal = document.getElementById("prompt-modal");
    const inputEl = document.getElementById("prompt-input");
    const submitBtn = document.getElementById("prompt-submit-btn");
    document.getElementById("prompt-title").innerText = title;
    document.getElementById("prompt-label").innerText = label;
    inputEl.value = defaultValue;
    inputEl.placeholder = placeholder;
    submitBtn.innerText = confirmText;
    modal.style.display = "flex";
    setTimeout(() => { inputEl.focus(); inputEl.select(); }, 40);

    const handleSubmit = () => {
        const val = inputEl.value.trim();
        if (!val) return;
        modal.style.display = "none";
        onConfirm(val);
    };
    submitBtn.onclick = handleSubmit;
    inputEl.onkeydown = (e) => {
        if (e.key === "Enter") handleSubmit();
        if (e.key === "Escape") closePromptDialog();
    };
}

function closePromptDialog() {
    document.getElementById("prompt-modal").style.display = "none";
}

function showConfirmDialog({ title, message, confirmText = "Confirm", danger = true, onConfirm }) {
    const modal = document.getElementById("confirm-modal");
    const btn = document.getElementById("confirm-action-btn");
    document.getElementById("confirm-title").innerText = title;
    document.getElementById("confirm-message").innerText = message;
    btn.innerText = confirmText;
    btn.className = danger ? "btn btn-danger" : "btn btn-primary";
    modal.style.display = "flex";
    btn.onclick = () => {
        modal.style.display = "none";
        onConfirm();
    };
}

function closeConfirmDialog() {
    document.getElementById("confirm-modal").style.display = "none";
}

function createFolderPrompt() {
    showPromptDialog({
        title: "New folder",
        label: "Folder name",
        placeholder: "Untitled folder",
        confirmText: "Create",
        onConfirm: async (name) => {
            try {
                const res = await fetch("/api/folders", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name, parent_id: currentFolderId })
                });
                if (!res.ok) throw new Error("Failed to create folder");
                showToast(`Created "${name}"`, "success");
                loadDriveContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

function promptRenameFolder(id, currentName) {
    showPromptDialog({
        title: "Rename folder",
        label: "New name",
        defaultValue: currentName,
        confirmText: "Rename",
        onConfirm: async (newName) => {
            if (newName === currentName) return;
            try {
                const res = await fetch(`/api/folders/${id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name: newName })
                });
                if (!res.ok) throw new Error("Failed to rename folder");
                showToast("Folder renamed", "success");
                loadDriveContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

function confirmDeleteFolder(id, name) {
    showConfirmDialog({
        title: "Move folder to trash?",
        message: `"${name}" and its contents will be moved to Trash and automatically purged after 30 days.`,
        confirmText: "Move to trash",
        danger: true,
        onConfirm: async () => {
            try {
                const res = await fetch(`/api/folders/${id}`, { method: "DELETE" });
                if (!res.ok) throw new Error("Failed to move folder to trash");
                showToast(`Moved "${name}" to trash`, "success");
                deselectAll();
                loadDriveContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

function promptRenameFile(id, currentName) {
    showPromptDialog({
        title: "Rename file",
        label: "New name",
        defaultValue: currentName,
        confirmText: "Rename",
        onConfirm: async (newName) => {
            if (newName === currentName) return;
            try {
                const res = await fetch(`/api/files/${id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name: newName })
                });
                if (!res.ok) throw new Error("Failed to rename file");
                showToast("File renamed", "success");
                loadDriveContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

function confirmDeleteFile(id, name) {
    showConfirmDialog({
        title: "Move file to trash?",
        message: `"${name}" will be moved to Trash. You can restore it anytime within 30 days.`,
        confirmText: "Move to trash",
        danger: true,
        onConfirm: async () => {
            try {
                const res = await fetch(`/api/files/${id}`, { method: "DELETE" });
                if (!res.ok) throw new Error("Failed to move file to trash");
                showToast(`Moved "${name}" to trash`, "success");
                deselectAll();
                loadDriveContent();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

function batchTrashSelected() {
    if (selectedItems.size === 0) return;
    const count = selectedItems.size;
    showConfirmDialog({
        title: "Move to trash?",
        message: `Move ${count} selected item(s) to Trash? You can restore them from the Trash tab.`,
        confirmText: "Move to trash",
        danger: true,
        onConfirm: async () => {
            const fileIds = [];
            const folderIds = [];
            selectedItems.forEach(item => {
                if (item.type === "folder") folderIds.push(item.id);
                else fileIds.push(item.id);
            });
            try {
                const res = await fetch("/api/batch/trash", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ file_ids: fileIds, folder_ids: folderIds })
                });
                if (!res.ok) throw new Error("Failed to move items to trash");
                deselectAll();
                await loadDriveContent();
                showToast(`Moved ${count} item(s) to trash`, "success");
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

function downloadFile(id) {
    window.location.href = `/api/files/${encodeURIComponent(id)}/download`;
}

// --- Keyboard Shortcuts ---
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        closeContextMenu();
        closeNewMenu();
        closePreview();
        closeShareModal();
        closeQrModal();
        closeApiModal();
        closeMoveModal();
        closePromptDialog();
        closeConfirmDialog();
        closeChangelogModal();
        closeUpdateModal();
        closeHelpModal();
        return;
    }

    const previewModal = document.getElementById("preview-modal");
    if (previewModal && previewModal.style.display === "flex") {
        if (e.key === "ArrowLeft") { e.preventDefault(); navigatePreview(-1); }
        else if (e.key === "ArrowRight") { e.preventDefault(); navigatePreview(1); }
        else if (e.key === "+" || e.key === "=") { e.preventDefault(); adjustPreviewZoom(0.25); }
        else if (e.key === "-") { e.preventDefault(); adjustPreviewZoom(-0.25); }
        else if (e.key === "0") { e.preventDefault(); resetPreviewZoom(); }
        return;
    }

    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")) return;
    const anyModalOpen = Array.from(document.querySelectorAll(".modal-overlay")).some(m => m.style.display === "flex");
    if (anyModalOpen) return;

    if (e.key === "/") {
        e.preventDefault();
        const box = document.getElementById("search-box");
        if (box) box.focus();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && currentTab === "drive") {
        e.preventDefault();
        selectAll();
    } else if (e.key === "F2" && selectedItems.size === 1) {
        e.preventDefault();
        const item = Array.from(selectedItems.values())[0];
        if (item.type === "folder") promptRenameFolder(item.id, item.name);
        else promptRenameFile(item.id, item.name);
    } else if ((e.key === "Delete" || e.key === "Backspace") && selectedItems.size > 0 && currentTab === "drive") {
        e.preventDefault();
        batchTrashSelected();
    }
});

// --- Telegram MTProto Status & Reconnect ---
async function loadTelegramStatus() {
    const dot = document.getElementById("tg-status-dot");
    const title = document.getElementById("tg-status-title");
    const sub = document.getElementById("tg-account-sub");
    const disconnectBtn = document.getElementById("tg-disconnect-btn");
    const banner = document.getElementById("telegram-disconnected-banner");
    if (!dot || !title) return;

    try {
        const res = await fetch("/api/system/telegram");
        if (!res.ok) throw new Error("status unavailable");
        const data = await res.json();
        const state = data.state || (data.authorized ? "connected" : "disconnected");

        dot.className = "status-dot";
        if (data.authorized && state === "connected") {
            dot.classList.add("online");
            title.innerText = "Connected";
            const label = data.username ? "@" + data.username : (data.phone ? "+" + data.phone : (data.first_name || "Telegram"));
            if (sub) sub.innerText = label;
            if (disconnectBtn) disconnectBtn.style.display = "inline-flex";
            if (banner) banner.style.display = "none";
        } else if (state === "connecting" || state === "reconnecting") {
            dot.classList.add("reconnecting");
            title.innerText = state === "connecting" ? "Connecting..." : "Reconnecting...";
            if (sub) sub.innerText = "MTProto auto-healing";
            if (disconnectBtn) disconnectBtn.style.display = "inline-flex";
            if (banner) banner.style.display = "none";
        } else {
            dot.classList.add("offline");
            title.innerText = "Disconnected";
            if (sub) sub.innerText = "Run teledrive login";
            if (disconnectBtn) disconnectBtn.style.display = "none";
            if (banner) banner.style.display = "flex";
        }
    } catch (_) {
        dot.className = "status-dot reconnecting";
        title.innerText = "Checking...";
    }
}

async function reconnectTelegram() {
    try {
        const res = await fetch("/api/system/telegram/reconnect", { method: "POST" });
        if (!res.ok) throw new Error("Reconnect request failed");
        showToast("Reconnecting Telegram MTProto...", "info");
        setTimeout(loadTelegramStatus, 1500);
    } catch (err) {
        showToast(err.message, "error");
    }
}

function confirmDisconnectTelegram() {
    showConfirmDialog({
        title: "Disconnect Telegram account?",
        message: "The active MTProto session will be revoked. Your local SQLite folders and metadata remain safe, and you can pair again anytime via 'teledrive login'.",
        confirmText: "Disconnect",
        danger: true,
        onConfirm: async () => {
            try {
                const res = await fetch("/api/system/telegram/disconnect", { method: "POST" });
                if (!res.ok) throw new Error(await res.text() || "Disconnect failed");
                showToast("Telegram disconnected", "info");
                await loadTelegramStatus();
            } catch (err) {
                showToast(err.message, "error");
            }
        }
    });
}

// --- Help, Changelog & Auto-Update ---
function openHelpModal() { document.getElementById("help-modal").style.display = "flex"; }
function closeHelpModal() { document.getElementById("help-modal").style.display = "none"; }

let latestReleaseData = null;

async function checkSystemUpdate() {
    try {
        const res = await fetch("/api/system/update");
        if (!res.ok) return;
        const data = await res.json();
        if (data.update_available && data.release) {
            latestReleaseData = data;
            const badge = document.getElementById("sidebar-update-badge");
            const txt = document.getElementById("sidebar-update-text");
            if (badge) badge.style.display = "block";
            if (txt) txt.innerText = `Update to ${data.latest_version}`;
        }
    } catch (_) {}
}

function openUpdateModal() {
    if (latestReleaseData) {
        document.getElementById("update-current-ver").innerText = `v${latestReleaseData.current_version}`;
        document.getElementById("update-latest-ver").innerText = latestReleaseData.latest_version;
        document.getElementById("update-release-notes").innerText = latestReleaseData.release.body || "No release notes.";
    }
    document.getElementById("update-modal-content").style.display = "block";
    document.getElementById("update-modal-footer").style.display = "flex";
    document.getElementById("update-progress-container").style.display = "none";
    document.getElementById("update-modal").style.display = "flex";
}

function closeUpdateModal() { document.getElementById("update-modal").style.display = "none"; }

async function applyUpdate() {
    document.getElementById("update-modal-content").style.display = "none";
    document.getElementById("update-modal-footer").style.display = "none";
    document.getElementById("update-progress-container").style.display = "block";
    try {
        const res = await fetch("/api/system/update", { method: "POST" });
        if (!res.ok) throw new Error(await res.text() || "Update failed");
        let attempts = 0;
        const poll = setInterval(async () => {
            attempts++;
            try {
                const ping = await fetch("/api/changelog?t=" + Date.now());
                if (ping.ok) {
                    clearInterval(poll);
                    window.location.reload();
                }
            } catch (_) {
                if (attempts > 30) clearInterval(poll);
            }
        }, 1500);
    } catch (err) {
        document.getElementById("update-progress-container").style.display = "none";
        document.getElementById("update-modal-content").style.display = "block";
        document.getElementById("update-modal-footer").style.display = "flex";
        showToast("Update failed: " + err.message, "error");
    }
}

async function openChangelogModal() {
    const modal = document.getElementById("changelog-modal");
    const body = document.getElementById("changelog-body");
    const tag = document.getElementById("changelog-version-tag");
    modal.style.display = "flex";
    body.innerHTML = "<p style='color: var(--text-muted);'>Loading changelog...</p>";
    try {
        const res = await fetch("/api/changelog");
        if (!res.ok) throw new Error("Failed to load changelog");
        const data = await res.json();
        if (tag && data.version) tag.innerText = `Installed: v${data.version}`;
        body.innerHTML = renderChangelog(data.content, data.version);
    } catch (err) {
        body.innerHTML = `<p style="color: var(--danger);">${escapeHtml(err.message)}</p>`;
    }
}

function closeChangelogModal() { document.getElementById("changelog-modal").style.display = "none"; }

function renderChangelog(text, currentVersion) {
    if (!text) return "<p>No changelog available.</p>";
    const lines = text.split("\n");
    const releases = [];
    let cur = null;
    for (const raw of lines) {
        const line = raw.trimEnd();
        const vm = line.match(/^##\s+\[?([0-9a-zA-Z.-]+)\]?(?:\s*-\s*(\d{4}-\d{2}-\d{2}))?/);
        if (vm) {
            cur = { version: vm[1], date: vm[2] || "", items: [] };
            releases.push(cur);
            continue;
        }
        if (cur && line.trim()) cur.items.push(line);
    }
    if (releases.length === 0) return `<pre class="code-preview">${escapeHtml(text)}</pre>`;
    const cleanCur = (currentVersion || "").replace(/^v/, "").trim();
    return releases.map(rel => {
        const v = rel.version.replace(/^v/, "").trim();
        const isCurrent = cleanCur && v === cleanCur;
        const bodyHtml = rel.items.map(l => {
            if (l.startsWith("### ")) return `<div style="font-weight: 600; margin-top: 8px; color: var(--text-primary);">${escapeHtml(l.slice(4))}</div>`;
            if (l.trim().startsWith("- ")) return `<div style="padding-left: 12px; color: var(--text-secondary);">&bull; ${escapeHtml(l.trim().slice(2))}</div>`;
            return `<div style="color: var(--text-secondary);">${escapeHtml(l)}</div>`;
        }).join("");
        return `
            <div class="changelog-card ${isCurrent ? "is-current" : ""}">
                <div class="changelog-card-header">
                    <span class="changelog-ver-badge">v${escapeHtml(v)} ${isCurrent ? "(Current)" : ""}</span>
                    <span style="font-size: 12px; color: var(--text-muted);">${escapeHtml(rel.date)}</span>
                </div>
                ${bodyHtml}
            </div>`;
    }).join("");
}

// --- Mobile Sidebar ---
function setupMobileSidebar() {
    const btn = document.getElementById("mobile-menu-btn");
    const sidebar = document.getElementById("sidebar");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (btn && sidebar && backdrop) {
        btn.addEventListener("click", () => {
            sidebar.classList.toggle("open");
            backdrop.classList.toggle("open");
        });
        backdrop.addEventListener("click", closeMobileSidebar);
    }
}

function closeMobileSidebar() {
    const sidebar = document.getElementById("sidebar");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (sidebar) sidebar.classList.remove("open");
    if (backdrop) backdrop.classList.remove("open");
}

// --- Helpers ---
function getFileExt(filename = "") {
    const idx = filename.lastIndexOf(".");
    return idx > 0 ? filename.slice(idx + 1).slice(0, 5) : "";
}

function getFileCategory(mime, filename = "") {
    mime = (mime || "").toLowerCase();
    const ext = getFileExt(filename).toLowerCase();
    if (mime.startsWith("video/") || ["mp4", "m4v", "mkv", "avi", "mov", "webm"].includes(ext)) return { category: "video", icon: "film" };
    if (mime.startsWith("audio/") || ["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus"].includes(ext)) return { category: "audio", icon: "music" };
    if (mime.startsWith("image/") || ["jpg", "jpeg", "png", "gif", "webp", "svg", "avif", "bmp", "heic", "heif"].includes(ext)) return { category: "image", icon: "image" };
    if (mime === "application/pdf" || ext === "pdf") return { category: "pdf", icon: "file-text" };
    if (["zip", "tar", "gz", "tgz", "7z", "rar", "xz", "bz2"].includes(ext)) return { category: "archive", icon: "archive" };
    if (mime.startsWith("text/") || ["txt", "md", "json", "go", "py", "js", "ts", "html", "css", "yaml", "yml", "sql", "sh", "log", "env"].includes(ext)) return { category: "code", icon: "file-text" };
    return { category: "file", icon: "file" };
}

function formatSize(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function formatEta(seconds) {
    if (!isFinite(seconds) || seconds < 1) return "<1s";
    if (seconds < 60) return `${Math.ceil(seconds)}s left`;
    const m = Math.floor(seconds / 60);
    const s = Math.ceil(seconds % 60);
    return `${m}m ${s}s left`;
}

function formatDate(dateStr) {
    if (!dateStr) return "";
    return new Date(dateStr).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatDateTime(dateStr) {
    if (!dateStr) return "";
    return new Date(dateStr).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function escapeAttr(str) {
    if (str === null || str === undefined) return "";
    return String(str)
        .replace(/\\/g, "\\\\")
        .replace(/'/g, "\\'")
        .replace(/\r/g, "")
        .replace(/\n/g, "\\n")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        if (signal) {
            signal.addEventListener("abort", () => {
                clearTimeout(timer);
                reject(new DOMException("Aborted", "AbortError"));
            }, { once: true });
        }
    });
}

function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text)
            .then(() => showToast("Copied to clipboard", "success"))
            .catch(() => fallbackCopyText(text));
        return;
    }
    fallbackCopyText(text);
}

function fallbackCopyText(text) {
    try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        ta.style.pointerEvents = "none";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        if (ok) showToast("Copied to clipboard", "success");
        else showToast("Failed to copy", "error");
    } catch (_) {
        showToast("Failed to copy", "error");
    }
}
