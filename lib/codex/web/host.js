// 将 DSH 模块的组件挂载到独立页面，沿用原来的表单、状态和请求路径。
window.__ModuleLoader__ = {
  load({ factory }) {
    const session = window.__shopAccountsSession;
    delete window.__shopAccountsSession;
    delete window.__ModuleLoader__;
    const app = factory(() => window.React);
    app.mount(document.getElementById('shop-accounts-root'), window.ReactDOM, session);
  },
};
