import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { enableFreeze } from 'react-native-screens';
import { FloatingAudioPlayer } from './src/components/FloatingAudioPlayer';
import { MilestoneToast } from './src/components/MilestoneToast';
import { TunerModal } from './src/components/TunerModal';
import { AppNavigator } from './src/navigation/AppNavigator';
import { AppStateProvider } from './src/state/AppStateContext';
import { AudioPreviewProvider } from './src/state/AudioPreviewContext';

enableFreeze(true);

export default function App() {
  return (
    <SafeAreaProvider>
      <AppStateProvider>
        <AudioPreviewProvider>
          <StatusBar style="light" />
          <AppNavigator />
          <FloatingAudioPlayer />
          <TunerModal />
          <MilestoneToast />
        </AudioPreviewProvider>
      </AppStateProvider>
    </SafeAreaProvider>
  );
}
