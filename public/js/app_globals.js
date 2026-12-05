// 全局变量
// 只保留仍然存在的源，避免旧 localStorage 里残留已删除的 key
const DEFAULT_SELECTED_APIS = ['ffzy', 'zuid', 'zy360', 'mdzy', 'heimuer'];
let selectedAPIs = JSON.parse(localStorage.getItem('selectedAPIs') || 'null') || DEFAULT_SELECTED_APIS.slice();
try {
  selectedAPIs = selectedAPIs.filter(k => (typeof API_SITES !== 'undefined' && API_SITES[k]) || String(k).indexOf('custom_') === 0);
  if (!selectedAPIs.length) selectedAPIs = DEFAULT_SELECTED_APIS.slice();
} catch (e) {
  selectedAPIs = DEFAULT_SELECTED_APIS.slice();
}
let customAPIs = JSON.parse(localStorage.getItem('customAPIs') || '[]'); // 存储自定义API列表

// 添加当前播放的集数索引
let currentEpisodeIndex = 0;
// 添加当前视频的所有集数
let currentEpisodes = [];
// 添加当前视频的标题
let currentVideoTitle = '';
// 全局变量用于倒序状态
let episodesReversed = false;

// Note: window.currentDetailContext was removed as per previous comments in the original app.js
// If any other global variables are identified as needed during further refactoring, they can be added here.