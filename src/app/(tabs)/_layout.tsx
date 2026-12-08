import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme';
import { WebSidebar } from '../../components/WebSidebar';
import { useWideWeb } from '../../lib/useWideWeb';

export default function TabsLayout() {
  // Wide browser windows show a sidebar on the left instead of the bottom tab bar.
  const wide = useWideWeb();

  return (
    <Tabs
      tabBar={
        wide
          ? ({ state, navigateToTab }) => (
              <WebSidebar
                tabs={state.routes.map(r => ({ key: r.key, name: r.name }))}
                activeKey={state.routes[state.index].key}
                onSelectTab={navigateToTab}
              />
            )
          : undefined
      }
      screenOptions={{
        headerShown: false,
        tabBarPosition: wide ? 'left' : 'bottom',
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarStyle: { backgroundColor: colors.bg, borderTopColor: colors.border },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ size, focused }) => (
            <Ionicons name={focused ? 'home' : 'home-outline'} size={size} color={focused ? colors.text : colors.textFaint} />
          ),
        }}
      />
      <Tabs.Screen
        name="library"
        options={{
          title: 'Library',
          tabBarIcon: ({ size, focused }) => (
            <Ionicons name={focused ? 'library' : 'library-outline'} size={size} color={focused ? colors.text : colors.textFaint} />
          ),
        }}
      />
    </Tabs>
  );
}
