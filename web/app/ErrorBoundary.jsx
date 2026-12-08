import React from 'react';

/**
 * 应用级错误边界：渲染期抛错时不要让整页白屏，
 * 给一个可读的回退界面 + 「重新加载」按钮。
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {error: null};
  }

  static getDerivedStateFromError(error) {
    return {error};
  }

  componentDidCatch(error, info) {
    // 控制台留一份完整栈，方便排查；界面上只显示一句话。
    try { console.error('[Quorum] 渲染出错', error, info); } catch { /* ignore */ }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = String(this.state.error?.message || this.state.error || '未知错误');
    return (
      <div className="app-crash" role="alert">
        <h1>界面出现了一个错误</h1>
        <p className="app-crash-msg">{message}</p>
        <div className="app-crash-actions">
          <button type="button" className="ctl-pill" onClick={() => this.setState({error: null})}>重试</button>
          <button type="button" className="ctl-pill ctl-danger" onClick={() => window.location.reload()}>重新加载</button>
        </div>
      </div>
    );
  }
}
