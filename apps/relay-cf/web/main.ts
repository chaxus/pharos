/** 客户端启动入口 (约定同 apps/web/views/client.ts)。 */
import 'ranui/theme-switch'; // 注册 <r-theme-switch>
import 'ranui/button'; // 注册 <r-button>
import 'ranui/icon'; // 注册 <r-icon>(导航栏 GitHub 图标)
import 'ranui/select'; // 注册 <r-select> / <r-option>(语言、项目目录)
import 'ranui/message'; // 注册 <r-message>
import { initTheme } from 'ranui/theme';
import './style.css';
import { mountApp } from './app.ts';

initTheme(); // 恢复持久化的 明/暗/跟随系统
mountApp();

// PWA:支持"添加到主屏幕"、断网打开壳
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
