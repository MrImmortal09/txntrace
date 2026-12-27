import React from 'react';
import { createBottomTabNavigator, BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { TabBar } from '../components/TabBar';
import { TabBarShown } from '../components/ui';
import { ReviewQueueProvider } from '../services/reviewQueue';

import HomeScreen from './HomeScreen';
import ReviewScreen from './ReviewScreen';
import CardsScreen from './CardsScreen';
import CardDetailScreen from './CardDetailScreen';
import FriendsScreen from './FriendsScreen';
import FriendDetailScreen from './FriendDetailScreen';
import SettingsScreen from './SettingsScreen';
import SortedScreen from './SortedScreen';
import StatementsScreen from './StatementsScreen';
import LogsScreen from './LogsScreen';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();
const Root = createNativeStackNavigator();

// Every screen draws its own heading and Back button over the page wash, so
// the native headers stay off. Swiping back still works.
const noHeader = { headerShown: false };

const CardsStack = () => (
  <Stack.Navigator screenOptions={noHeader}>
    <Stack.Screen name="CardsList" component={CardsScreen} />
    <Stack.Screen name="CardDetail" component={CardDetailScreen} />
  </Stack.Navigator>
);

const FriendsStack = () => (
  <Stack.Navigator screenOptions={noHeader}>
    <Stack.Screen name="FriendsList" component={FriendsScreen} />
    <Stack.Screen name="FriendDetail" component={FriendDetailScreen} />
  </Stack.Navigator>
);

const renderTabBar = (props: BottomTabBarProps) => <TabBar {...props} />;

const Tabs = () => (
  <TabBarShown.Provider value={true}>
    <Tab.Navigator tabBar={renderTabBar} screenOptions={noHeader}>
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Review" component={ReviewScreen} />
      <Tab.Screen name="Cards" component={CardsStack} />
      <Tab.Screen name="Friends" component={FriendsStack} />
    </Tab.Navigator>
  </TabBarShown.Provider>
);

/** The four tabs, with Settings and what's under it opening over them. */
export const TabNavigator = () => (
  <ReviewQueueProvider>
    <Root.Navigator screenOptions={noHeader}>
      <Root.Screen name="Tabs" component={Tabs} />
      <Root.Screen name="Settings" component={SettingsScreen} />
      <Root.Screen name="Sorted" component={SortedScreen} />
      <Root.Screen name="Statements" component={StatementsScreen} />
      <Root.Screen name="Logs" component={LogsScreen} />
    </Root.Navigator>
  </ReviewQueueProvider>
);
