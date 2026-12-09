import React from 'react';
import {Avatar} from '@astryxdesign/core/Avatar';
import {AvatarStatusDot} from '@astryxdesign/core/Avatar';
import {brandSrc} from './bridge';

/** rail 态放大：52 / 40（保留导出供测试与调用方复用）。 */
export function hudMetrics(rail) {
  return rail ? {size: 52, ring: 3.5, logo: 28} : {size: 40, ring: 3, logo: 22};
}

const STATUS_VARIANT = {
  busy: 'success',
  waiting: 'error',
  done: 'success',
  failed: 'error',
  idle: 'neutral',
};

const STATUS_LABEL = {
  busy: '进行中',
  waiting: '等你回复',
  done: '完成',
  failed: '失败',
  idle: '空闲',
};

/** Agent HUD：Astryx Avatar 承载品牌头像，状态点承载运行态。 */
export default function AgentHud({agent, rail = false, label}) {
  const metrics = hudMetrics(rail);
  const status = agent?.state || agent?.status || 'idle';
  const name = label || agent?.display_name || agent?.id || 'Agent';
  return (
    <Avatar
      src={brandSrc(agent?.runtime || agent?.id)}
      name={name}
      alt={name}
      size={rail ? 48 : 40}
      tooltip={name + ' · ' + (STATUS_LABEL[status] || '空闲')}
      status={<AvatarStatusDot variant={STATUS_VARIANT[status] || 'neutral'} label={STATUS_LABEL[status] || '空闲'} />}
    />
  );
}
