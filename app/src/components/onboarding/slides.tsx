import React from 'react';
import { Platform } from 'react-native';
import { IconCards, IconFriends, IconHome, IconReview } from '../TabIcons';
import type { IconName } from '../ui';
import { ReviewCardDemo, SmsFlowDemo, SwipeRowDemo } from './GestureDemos';
import { CardsVisual, FriendsVisual, HomeVisual, TabRecapVisual, WelcomeVisual } from './MockVisuals';
import { APP_NAME, APP_NAME_FULL } from '../../constants/appName';

export interface SlidePoint {
  icon: IconName;
  lead: string;
  text: string;
}

export interface Slide {
  key: string;
  /** Where in the app this lives, shown above the title. */
  eyebrow?: { label: string; Icon?: React.ComponentType<{ color: string; size?: number }> };
  title: string;
  /** The italic line under the title. */
  remark?: string;
  body: string;
  points: SlidePoint[];
  /** `active` is true while this slide is the one on screen. */
  Visual: React.ComponentType<{ active: boolean }>;
  footnote?: string;
  /** Shown only on the first-run tour, which asks for permissions once it ends. */
  firstRunFootnote?: string;
}

const isIOS = Platform.OS === 'ios';

export const SLIDES: Slide[] = [
  {
    key: 'welcome',
    title: `Welcome to ${APP_NAME}`,
    remark: 'Your spending, written down.',
    body: `${APP_NAME_FULL} turns the SMS your bank already sends into a clear record. No bank logins, and no typing in every expense.`,
    points: [
      { icon: 'message-square-text', lead: 'Reads bank SMS', text: 'and picks out the amount, merchant and account.' },
      { icon: 'check', lead: 'You decide', text: 'which spends are yours and which to split with friends.' },
      { icon: 'lock', lead: 'Kept on this phone.', text: 'Backup and web sync are optional.' },
    ],
    Visual: WelcomeVisual,
    footnote: 'Swipe left or tap Next',
  },
  {
    key: 'sms',
    eyebrow: { label: 'How it works' },
    title: 'A bank SMS becomes a transaction',
    body: isIOS
      ? `iOS doesn’t let apps read your messages, so a one-time Shortcuts automation hands each bank SMS to ${APP_NAME_FULL} in the background.`
      : `When a bank SMS arrives, ${APP_NAME_FULL} reads it on your phone and adds it to Review. Allow SMS access when Android asks; that’s what makes it automatic.`,
    points: [
      isIOS
        ? {
            icon: 'settings',
            lead: 'Set it up once:',
            text: 'the steps are in Settings, at the top of Home. Only messages that arrive after that are picked up.',
          }
        : {
            icon: 'smartphone',
            lead: 'Automatic:',
            text: 'new bank SMS are picked up as they arrive. Messages already in your inbox aren’t imported.',
          },
      {
        icon: 'plus',
        lead: 'Missed one?',
        text: 'Tap + in Review and paste it. You see what was read before you save it.',
      },
    ],
    Visual: SmsFlowDemo,
  },
  {
    key: 'sort',
    eyebrow: { label: 'Review', Icon: IconReview },
    title: 'Sort new spends as a list',
    remark: 'Swipe right, and it’s done.',
    body: 'Everything new waits in Review until you say what it is.',
    points: [
      { icon: 'arrow-right', lead: 'Swipe right', text: 'or tap Mine to mark one as yours.' },
      { icon: 'users', lead: 'Split', text: 'shares a spend with friends. For money coming in, pick Mine or Friend.' },
      { icon: 'search', lead: 'Tap one', text: 'to see everything about it, with the bank’s own message.' },
    ],
    Visual: SwipeRowDemo,
  },
  {
    key: 'review',
    eyebrow: { label: 'Review', Icon: IconReview },
    title: 'Or go one by one',
    remark: 'For tidier records.',
    body: 'Switch Review to One by one to give each spend a category and a note as you go.',
    points: [
      { icon: 'layers', lead: 'Swipe the card', text: 'to look through them. Swiping never saves anything.' },
      { icon: 'tag', lead: 'Save & next', text: 'keeps the category and note, then brings up the next one.' },
      { icon: 'gift', lead: 'On a credit card?', text: 'Pick the reward it earns, such as 5% on online shopping.' },
    ],
    Visual: ReviewCardDemo,
  },
  {
    key: 'friends',
    eyebrow: { label: 'Friends', Icon: IconFriends },
    title: 'Who owes whom',
    body: 'Splits turn into balances. When a friend pays you back, it clears their oldest share first.',
    points: [
      { icon: 'link', lead: 'Match a payer once', text: 'and later payments from that name match by themselves.' },
      { icon: 'hand-coins', lead: 'Paid in cash?', text: 'Open the friend and tap I paid them or They paid me.' },
      { icon: 'plus', lead: 'The + button', text: 'adds an expense with anyone in your contacts.' },
    ],
    Visual: FriendsVisual,
    firstRunFootnote: `After the tour, ${APP_NAME} asks for your contacts, so you can pick friends and their payments match to them.`,
  },
  {
    key: 'home',
    eyebrow: { label: 'Home', Icon: IconHome },
    title: 'Where your money went',
    body: 'Home adds up the spends you marked as yours, and says how you’re doing against last month.',
    points: [
      { icon: 'calendar', lead: 'Tap the month', text: 'for the last 30 days, this year or dates of your own.' },
      { icon: 'chart-pie', lead: 'Tap a category', text: 'to see only those spends in the list below.' },
      { icon: 'pencil', lead: 'Tap a spend,', text: 'then Edit, to fix its category or add a note.' },
    ],
    Visual: HomeVisual,
  },
  {
    key: 'cards',
    eyebrow: { label: 'Cards', Icon: IconCards },
    title: 'What’s due, and what you earned',
    body: 'Add a card once. Its spends are found by the last digits in the SMS.',
    points: [
      { icon: 'calendar-clock', lead: 'Set the statement day', text: 'to see what’s billed, paid and left to pay.' },
      { icon: 'gift', lead: 'Choose a rewards program', text: 'to work out the cashback or points each spend earns.' },
      { icon: 'search', lead: 'Log what you received', text: `and ${APP_NAME} tells you if the bank paid less than it should.` },
    ],
    Visual: CardsVisual,
  },
  {
    key: 'done',
    title: 'You’re all set',
    remark: 'A few extras worth knowing.',
    body: '',
    points: [
      { icon: 'copy', lead: 'Hold to copy', text: 'anything in a transaction’s details, like the amount or the SMS.' },
      { icon: 'mail', lead: 'Something missing?', text: `The message log in Settings shows every SMS ${APP_NAME} saw.` },
      { icon: 'lightbulb', lead: 'See this again', text: 'any time from Settings.' },
    ],
    Visual: TabRecapVisual,
  },
];
