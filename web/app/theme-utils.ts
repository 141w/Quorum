/** 主题变体共用：padding() 返回 Astryx Card 需要的 padding 变量四件套。 */
export function padding(top: number, right: number, bottom: number, left: number = right) {
  return {
    padding: top + 'px ' + right + 'px ' + bottom + 'px ' + left + 'px',
    paddingInline: left + 'px ' + right + 'px',
    paddingBlock: top + 'px ' + bottom + 'px',
    '--astryx-card-padding-inline': left + 'px ' + right + 'px',
    '--astryx-card-padding-inline-start': left + 'px',
    '--astryx-card-padding-inline-end': right + 'px',
    '--astryx-card-padding-block-start': top + 'px',
    '--astryx-card-padding-block-end': bottom + 'px',
  };
}
