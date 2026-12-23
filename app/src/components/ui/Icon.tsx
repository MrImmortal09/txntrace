import React from 'react';
import Svg, { Circle, Ellipse, Line, Path, Polyline, Rect } from 'react-native-svg';
import { ICONS, IconName, IconNode } from './iconPaths';

const TAGS: Record<IconNode[0], React.ComponentType<any>> = {
  path: Path,
  circle: Circle,
  rect: Rect,
  line: Line,
  polyline: Polyline,
  ellipse: Ellipse,
};

interface Props {
  name: IconName;
  color: string;
  size?: number;
  strokeWidth?: number;
}

export const Icon = ({ name, color, size = 20, strokeWidth = 2 }: Props) => (
  <Svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {(ICONS[name] as readonly IconNode[]).map(([tag, attrs], i) => {
      const Tag = TAGS[tag];
      return <Tag key={i} {...attrs} />;
    })}
  </Svg>
);
