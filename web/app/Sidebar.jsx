import React from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Text, Heading} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {ClickableCard} from '@astryxdesign/core/ClickableCard';
import {Badge} from '@astryxdesign/core/Badge';
import {Avatar} from '@astryxdesign/core/Avatar';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {Divider} from '@astryxdesign/core/Divider';
import {Cog6ToothIcon, MagnifyingGlassIcon} from '@heroicons/react/24/outline';
import {brandSrc, stateLabel} from './bridge';

function AgentRow({agent, selected, onSelect}) {
  return (
    <ClickableCard
      label={agent.display_name || agent.id}
      onClick={() => onSelect?.(agent)}
      padding={1}
      variant={selected ? 'muted' : 'transparent'}>
      <HStack gap={1.5} vAlign="center" className="omb-sidebar-row">
        <Avatar src={brandSrc(agent.runtime || agent.id)} name={agent.display_name || agent.id} size="sm" tooltip={false} />
        <VStack gap={0} className="omb-sidebar-copy">
          <Text weight="medium" maxLines={1}>{agent.display_name || agent.id}</Text>
          <Text type="supporting" color="secondary" maxLines={1}>
            {agent.last_thread_title || stateLabel(agent.state)}
          </Text>
        </VStack>
        {agent.waiting_on_you ? <Badge text="待你" tone="warning" /> : null}
      </HStack>
    </ClickableCard>
  );
}

export default function Sidebar({quorum, members, selected, onSelect, onQuorum, onSettings, filter, setFilter, size}) {
  const visible = members.filter((a) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return String(a.display_name || a.id).toLowerCase().includes(q) || String(a.id).toLowerCase().includes(q);
  });

  return (
    <VStack height="100%" className="omb-sidebar" gap={1} style={{'--omb-sidebar-size': size}}>
      <HStack gap={1.5} padding={2} vAlign="center">
        <img className="omb-brand-mark" src="./assets/quorum-logo-256.png" alt="Quorum" />
        <VStack gap={0} className="omb-sidebar-copy">
          <Heading level={2}>Quorum</Heading>
          <Text type="supporting" color="secondary">会诊总线</Text>
        </VStack>
      </HStack>

      <VStack paddingInline={2} className="omb-sidebar-copy">
        <TextInput
          label="搜索"
          isLabelHidden
          placeholder="搜索"
          value={filter}
          onChange={setFilter}
          startIcon={MagnifyingGlassIcon}
        />
      </VStack>

      <VStack paddingInline={2} paddingBlock={1} gap={0.5}>
        <Text className="omb-sidebar-section-label" type="supporting" color="secondary">会诊</Text>
        <AgentRow agent={quorum || {id: 'quorum', display_name: 'Quorum 会诊群', runtime: 'quorum', state: 'idle'}} selected={selected === 'quorum'} onSelect={() => onQuorum?.()} />
      </VStack>

      <Divider />

      <VStack paddingInline={2} paddingBlock={1} gap={0.5} className="omb-sidebar-scroll">
        <Text className="omb-sidebar-section-label" type="supporting" color="secondary">本机 Agent</Text>
        {visible.map((agent) => (
          <AgentRow key={agent.id} agent={agent} selected={selected === agent.id} onSelect={onSelect} />
        ))}
        {visible.length === 0 ? <Text type="supporting" color="secondary">没有匹配的 Agent</Text> : null}
      </VStack>

      <StackItem size="fill" />

      <Divider />

      <HStack gap={1} padding={2} vAlign="center">
        <IconButton
          label="设置"
          tooltip="设置：终端、Agent、群主与外观"
          variant="ghost"
          icon={<Icon icon={Cog6ToothIcon} />}
          onClick={onSettings}
        />
      </HStack>
    </VStack>
  );
}
