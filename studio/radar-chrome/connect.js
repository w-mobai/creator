const pathMatch = /^\/creator-radar\/[a-f0-9]{40}$/.test(location.pathname);
const message = document.querySelector('[data-creator-radar-connect]');
if (pathMatch && message) {
  chrome.runtime.sendMessage({ type: 'connect-radar' }).then(result => {
    message.textContent = result?.ok ? '正在打开抖音搜索页…' : '这次雷达搜索已结束，请在创作家重新搜索。';
  }).catch(() => { message.textContent = '雷达扩展连接失败，请在创作家重新搜索。'; });
}
