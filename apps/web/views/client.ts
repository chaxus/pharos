/** 客户端启动入口。 */
import 'ranui/theme-switch'; // 注册 <r-theme-switch>
import { initTheme } from 'ranui/theme';
import '@/styles/base.css';
import { mountApp } from '@/app';

initTheme(); // 恢复持久化的 明/暗/跟随系统
mountApp();
