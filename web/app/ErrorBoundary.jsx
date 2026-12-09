import React from 'react';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';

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
      <VStack gap={3} hAlign="center" height="100vh" padding={6} role="alert">
        <Heading level={1}>界面出现了一个错误</Heading>
        <Text type="supporting" maxLines={4}>{message}</Text>
        <HStack gap={2}>
          <Button label="重试" variant="secondary" onClick={() => this.setState({error: null})} />
          <Button label="重新加载" variant="destructive" onClick={() => window.location.reload()} />
        </HStack>
      </VStack>
    );
  }
}
