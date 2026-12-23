import React from 'react';
import { Icon } from './ui/Icon';

interface IconProps {
  color: string;
  size?: number;
}

// Shared by the tab bar and the first-run tutorial, which points at each tab.
export const IconHome = ({ color, size = 22 }: IconProps) => <Icon name="layout-dashboard" color={color} size={size} />;
export const IconReview = ({ color, size = 22 }: IconProps) => <Icon name="inbox" color={color} size={size} />;
export const IconCards = ({ color, size = 22 }: IconProps) => <Icon name="credit-card" color={color} size={size} />;
export const IconFriends = ({ color, size = 22 }: IconProps) => <Icon name="users" color={color} size={size} />;
export const IconSettings = ({ color, size = 22 }: IconProps) => <Icon name="settings" color={color} size={size} />;
