import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, FONT_FAMILIES, RADIUS, SPACING } from '../theme';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

/**
 * Root React ErrorBoundary so an unexpected render error in any screen or card
 * never hard-crashes the app without offering a clean recovery button.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return {
      hasError: true,
      errorMessage:
        error instanceof Error && error.message
          ? error.message
          : 'Error inesperado al renderizar la pantalla.',
    };
  }

  componentDidCatch(error: unknown): void {
    console.error('[AppErrorBoundary]', error);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <View style={styles.container}>
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Ionicons
              name="alert-circle-outline"
              size={30}
              color={COLORS.discardFeedback}
            />
          </View>
          <Text style={styles.title}>ALGO HA IDO MAL</Text>
          <Text style={styles.subtitle}>
            Se ha producido un error inesperado en la interfaz. Tus gustos y
            eventos guardados están a salvo.
          </Text>
          {this.state.errorMessage && (
            <Text style={styles.detail} numberOfLines={4}>
              {this.state.errorMessage}
            </Text>
          )}
          <Pressable
            onPress={this.handleReset}
            style={({ pressed }) => [
              styles.retryBtn,
              pressed && { opacity: 0.82 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Reintentar cargar la aplicación"
          >
            <Ionicons name="refresh" size={16} color={COLORS.onAccent} />
            <Text style={styles.retryBtnText}>VOLVER A INTENTAR</Text>
          </Pressable>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.md,
  },
  iconWrap: {
    width: 52,
    height: 52,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.discardFeedbackSoft,
    borderWidth: 1,
    borderColor: COLORS.discardFeedback,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 22,
    lineHeight: 26,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14.5,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 21,
  },
  detail: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    textAlign: 'center',
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 8,
    width: '100%',
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: SPACING.xs,
    paddingHorizontal: 20,
    height: 44,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
  },
  retryBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16,
    letterSpacing: 0.9,
    color: COLORS.onAccent,
  },
});
