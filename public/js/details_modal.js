// 详情 URL 与带缓存的取数（电视聚焦预取 + 点开复用）
function lvDetailUrl(sourceCode, id) {
  try {
    if (String(sourceCode).indexOf('custom_') === 0) {
      const customIndex = String(sourceCode).replace('custom_', '');
      const customApi = typeof getCustomApiInfo === 'function' ? getCustomApiInfo(customIndex) : null;
      if (!customApi) return null;
      const base = customApi.detail || customApi.url;
      return base + API_CONFIG.detail.path + encodeURIComponent(id);
    }
    const site = API_SITES[sourceCode];
    if (!site) return null;
    return (site.detail || site.api) + API_CONFIG.detail.path + encodeURIComponent(id);
  } catch (e) {
    return null;
  }
}
function lvDetailText(sourceCode, id, timeoutSecs) {
  window.__lvDetailCache = window.__lvDetailCache || {};
  const key = sourceCode + ':' + id;
  const hit = window.__lvDetailCache[key];
  if (hit && Date.now() - hit.at < 180000) {
    console.log('[LV] detail cache hit', key);
    return Promise.resolve(hit.body);
  }
  const url = lvDetailUrl(sourceCode, id);
  if (!url) return Promise.reject(new Error('detail url not found'));
  return tauriConstants.invoke('make_http_request', {
    options: { url: url, method: 'GET', headers: API_CONFIG.detail.headers, timeout_secs: timeoutSecs || 15 }
  }).then(function (res) {
    if (!(res.status >= 200 && res.status < 300)) {
      throw new Error('Failed to fetch details (via Rust). Status: ' + res.status);
    }
    window.__lvDetailCache[key] = { at: Date.now(), body: res.body };
    return res.body;
  });
}
window.lvPrefetchDetail = function (id, sourceCode) {
  if (!id || !sourceCode || !tauriConstants || !tauriConstants.invoke) return;
  try {
    lvDetailText(sourceCode, id, 8).catch(function () {});
  } catch (e) {}
};

// 显示详情 - 修改为支持自定义API
async function showDetails(id, vod_name, sourceCode) {
  // 密码保护校验
  if (window.isPasswordProtected && window.isPasswordVerified) {
    // Assuming these are globally available
    if (window.isPasswordProtected() && !window.isPasswordVerified()) {
      if (typeof showPasswordModal === 'function') showPasswordModal();else console.error("showPasswordModal not defined");
      return;
    }
  }
  if (!id) {
    if (typeof showToast === 'function') showToast('视频ID无效', 'error');else console.warn('showToast not defined');
    return;
  }
  if (typeof showLoading === 'function') showLoading();else console.log("Loading details..."); // Assuming showLoading is global

  try {
    let apiParams = ''; // Not used with current direct URL construction

    // tauriConstants assumed to be global (from apiUtils.js)
    if (!tauriConstants || !tauriConstants.invoke) {
      console.error('[MY_APP_DEBUG_APP_DETAIL] Tauri invoke function is not available.');
      throw new Error('Tauri API (invoke) not available for detail request.');
    }
    const bodyText = await lvDetailText(sourceCode, id, 15);
    const data = JSON.parse(bodyText);
    const modal = document.getElementById('modal');
    const modalTitleEl = document.getElementById('modalTitle'); // Renamed to avoid conflict
    const modalContent = document.getElementById('modalContent');
    const videoData = data.list && data.list.length > 0 ? data.list[0] : null;
    let sourceNameDisplay = '';
    if (videoData && videoData.source_name) {
      sourceNameDisplay = videoData.source_name;
    } else if (sourceCode) {
      if (sourceCode.startsWith('custom_')) {
        const customIndex = sourceCode.replace('custom_', '');
        const customApi = typeof getCustomApiInfo === 'function' ? getCustomApiInfo(customIndex) : null;
        if (customApi) sourceNameDisplay = customApi.name;
      } else if (API_SITES[sourceCode]) {
        sourceNameDisplay = API_SITES[sourceCode].name;
      }
    }
    const sourceNameSpan = sourceNameDisplay ? ` <span class="text-sm font-normal text-gray-400">(${(sourceNameDisplay || '').replace(/</g, '<').replace(/>/g, '>')})</span>` : '';
    const safeVodName = (vod_name || (videoData ? videoData.vod_name : '未知视频')).replace(/</g, '<').replace(/>/g, '>');
    modalTitleEl.innerHTML = `<span class="break-words">${safeVodName}</span>${sourceNameSpan}`;

    // currentVideoTitle from app_globals.js
    currentVideoTitle = vod_name || (videoData ? videoData.vod_name : '未知视频');
    let episodesRaw = videoData ? videoData.vod_play_url : null;
    let parsedEpisodes = [];
    if (episodesRaw && typeof episodesRaw === 'string') {
      // 2.1.0：不再只取第一条线路，按“m3u8 集数最多”选
      const groups = String(episodesRaw).split('$$$').map(function (g, gi) {
        const eps = String(g).split('#').map(function (singleEpisodeStr) {
          const parts = singleEpisodeStr.split('$');
          const u = parts.length > 1 ? parts[1] : '';
          if (u && (u.indexOf('http://') === 0 || u.indexOf('https://') === 0)) {
            return { name: parts[0], url: u.replace(/"/g, '"') };
          }
          return null;
        }).filter(function (ep) { return ep && ep.url; });
        return { i: gi, eps: eps, m3u8: eps.filter(function (ep) { return /\.m3u8/i.test(ep.url); }).length };
      }).filter(function (g) { return g.eps.length; });
      groups.sort(function (a, b) { return (b.m3u8 - a.m3u8) || (b.eps.length - a.eps.length); });
      if (groups.length) {
        parsedEpisodes = groups[0].eps;
        console.log('[LV] detail groups=' + groups.length + ' picked=' + groups[0].i + ' m3u8=' + groups[0].m3u8);
      }
      console.log('[AppDebug] parsedEpisodes.length:', parsedEpisodes.length);
    }
    if (parsedEpisodes.length > 0) {
      currentEpisodes = parsedEpisodes.map(ep => ep.url); // currentEpisodes from app_globals.js
      episodesReversed = false; // episodesReversed from app_globals.js
      modalContent.innerHTML = `
                <div class="flex justify-end mb-2">
                    <button onclick="toggleEpisodeOrder('${sourceCode}')" class="px-4 py-1 bg-[#222] hover:bg-[#333] border border-[#333] rounded-lg transition-colors flex items-center space-x-1">
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                            <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-11a1 1 0 10-2 0v3.586L7.707 9.293a1 1 0 00-1.414 1.414l3 3a1 1 0 001.414 0l3-3a1 1 0 00-1.414-1.414L11 10.586V7z" clip-rule="evenodd" />
                        </svg>
                        <span>倒序排列</span>
                    </button>
                    <button title="批量复制播放链接" onclick="copyLinks()" class="ml-2 px-2 py-1 bg-[#222] hover:bg-[#333] border border-[#333] text-white rounded-lg transition">
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                        </svg>
                    </button>
                </div>
                <div id="episodesGrid" class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                    ${renderEpisodes(currentVideoTitle, sourceCode, parsedEpisodes)}
                </div>
            `;
    } else {
      modalContent.innerHTML = '<p class="text-center text-gray-400 py-8">没有找到可播放的视频</p>';
    }
    if (modal) modal.classList.remove('hidden');
  } catch (error) {
    console.error('获取详情错误:', error);
    let errorMsg = '获取详情失败，请稍后重试';
    if (error && error.message && error.message.toLowerCase().includes('json')) {
      errorMsg = '获取详情失败：返回的数据格式不是有效的JSON。';
    } else if (error && error.message) {
      errorMsg = `获取详情失败：${error.message}`;
    }
    if (typeof showToast === 'function') showToast(errorMsg, 'error');else console.error(errorMsg);
  } finally {
    if (typeof hideLoading === 'function') hideLoading();else console.log("Details loading complete."); // Assuming hideLoading is global
  }
}

// 辅助函数用于渲染剧集按钮
function renderEpisodes(vodName, sourceCode, parsedEpisodesArray) {
  if (!parsedEpisodesArray || parsedEpisodesArray.length === 0) return '';

  // episodesReversed and currentEpisodes from app_globals.js
  const episodesToRender = episodesReversed ? [...parsedEpisodesArray].reverse() : [...parsedEpisodesArray];
  return episodesToRender.map((episodeData, loopIndex) => {
    const originalUrl = episodeData.url;
    let realIndex = currentEpisodes.indexOf(originalUrl);
    if (realIndex === -1) {
      realIndex = episodesReversed ? parsedEpisodesArray.length - 1 - loopIndex : loopIndex;
    }
    const safeEpisodeUrl = (episodeData.url || '').replace(/"/g, '"');
    const safeVodName = (vodName || '').replace(/"/g, '"');
    const displayEpisodeText = `第${loopIndex + 1}集`;
    const tooltipText = (episodeData.name || displayEpisodeText).replace(/</g, '<').replace(/>/g, '>');

    // playVideo is expected to be in player_navigation.js
    return `
            <button id="episode-${realIndex}" onclick="if(typeof playVideo === 'function') playVideo('${safeEpisodeUrl}','${safeVodName}', '${sourceCode}', ${realIndex}); else console.error('playVideo not defined')" 
                    class="px-4 py-2 bg-[#222] hover:bg-[#333] border border-[#333] rounded-lg transition-colors text-center episode-btn truncate" title="${tooltipText}">
                ${displayEpisodeText}
            </button>
        `;
  }).join('');
}

// 复制视频链接到剪贴板
function copyLinks() {
  // currentEpisodes and episodesReversed from app_globals.js
  const episodes = episodesReversed ? [...currentEpisodes].reverse() : currentEpisodes;
  const linkList = episodes.join('\r\n');
  navigator.clipboard.writeText(linkList).then(() => {
    if (typeof showToast === 'function') showToast('播放链接已复制', 'success');else console.log('Links copied.');
  }).catch(err => {
    if (typeof showToast === 'function') showToast('复制失败，请检查浏览器权限', 'error');else console.error('Copy failed:', err);
  });
}

// 切换排序状态的函数
function toggleEpisodeOrder(sourceCode) {
  episodesReversed = !episodesReversed; // episodesReversed from app_globals.js
  const episodesGrid = document.getElementById('episodesGrid');
  if (episodesGrid) {
    // currentVideoTitle from app_globals.js
    // We need the parsedEpisodes array again to re-render.
    // This implies showDetails should probably store parsedEpisodes temporarily if not re-fetching.
    // For now, assuming currentEpisodes (which are just URLs) can be mapped back to names if needed,
    // or that renderEpisodes can work with just URLs if names are not critical for re-render.
    // A better approach would be to pass the full parsedEpisodes array to toggleEpisodeOrder or store it.
    // Let's assume currentEpisodes (URLs) and currentVideoTitle are sufficient for a simplified re-render for now.
    // To properly re-render with names, we'd need the original parsedEpisodes.
    // This is a limitation of the current split.
    // A quick fix: re-parse from currentEpisodes if names are needed, or simplify renderEpisodes.
    // For now, it will re-render using currentEpisodes (URLs) and generate "第X集" as names.

    // Re-creating a simplified parsedEpisodes from currentEpisodes for rendering purposes
    const tempParsedEpisodes = currentEpisodes.map((url, index) => ({
      name: `第 ${index + 1} 集`,
      url: url
    }));
    episodesGrid.innerHTML = renderEpisodes(currentVideoTitle, sourceCode, tempParsedEpisodes);
  }
  const toggleBtn = document.querySelector(`button[onclick="toggleEpisodeOrder('${sourceCode}')"]`);
  if (toggleBtn) {
    toggleBtn.querySelector('span').textContent = episodesReversed ? '正序排列' : '倒序排列';
    const arrowIcon = toggleBtn.querySelector('svg');
    if (arrowIcon) {
      arrowIcon.style.transform = episodesReversed ? 'rotate(180deg)' : 'rotate(0deg)';
    }
  }
}