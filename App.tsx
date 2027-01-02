import {
  BarlowCondensed_500Medium,
  BarlowCondensed_600SemiBold,
  BarlowCondensed_700Bold,
  BarlowCondensed_800ExtraBold,
} from '@expo-google-fonts/barlow-condensed';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { enableFreeze } from 'react-native-screens';
import { AppErrorBoundary } from './src/components/AppErrorBoundary';
import { FloatingReactionOverlay } from './src/components/FloatingReactionOverlay';
import { MiniPlayer } from './src/components/MiniPlayer';
import { MilestoneToast } from './src/components/MilestoneToast';
import { SignalFaderOverlay } from './src/components/SignalFaderOverlay';
import { TunerModal } from './src/components/TunerModal';
import { AppNavigator } from './src/navigation/AppNavigator';
import { AppStateProvider } from './src/state/AppStateContext';
import { AudioPreviewProvider } from './src/state/AudioPreviewContext';
import { hydrateSignalFaderSettings } from './src/state/faderSettings';
import { hydrateAffinityPalette } from './src/state/paletteState';
import { hydrateRadarScope } from './src/state/radarViewState';

enableFreeze(true);
hydrateRadarScope();
hydrateAffinityPalette();
hydrateSignalFaderSettings();

export default function App() {
  // Non-blocking font load: never stall cold boot while Barlow Condensed registers;
  // React Native swaps seamlessly as soon as bundled fonts finish loading.
  useFonts({
    BarlowCondensed_500Medium,
    BarlowCondensed_600SemiBold,
    BarlowCondensed_700Bold,
    BarlowCondensed_800ExtraBold,
  });

  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <AppStateProvider>
          <AudioPreviewProvider>
            <StatusBar style="light" />
            <AppNavigator />
            <MiniPlayer />
            <TunerModal />
            <MilestoneToast />
            <FloatingReactionOverlay />
            <SignalFaderOverlay />
          </AudioPreviewProvider>
        </AppStateProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}
