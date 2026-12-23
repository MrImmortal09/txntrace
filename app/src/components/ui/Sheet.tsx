import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, StyleProp, StyleSheet, TouchableOpacity, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { RoundButton } from './Controls';
import { Text } from './Text';

interface HeadProps {
  title: string;
  note?: string;
  onClose: () => void;
  closeLabel?: string;
  /** Sits before the close button. */
  right?: React.ReactNode;
}

export const SheetHead = ({ title, note, onClose, closeLabel = 'Close', right }: HeadProps) => {
  const { colors } = useTheme();
  return (
    <View style={styles.head}>
      <View style={styles.headText}>
        <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
          {title}
        </Text>
        {note ? <Text style={[styles.note, { color: colors.textSecondary }]}>{note}</Text> : null}
      </View>
      {right}
      <View style={[styles.close, { backgroundColor: colors.field }]}>
        <RoundButton icon="x" onPress={onClose} accessibilityLabel={closeLabel} size={36} />
      </View>
    </View>
  );
};

interface DialogProps {
  visible: boolean;
  onClose: () => void;
  /** What a tap outside does, when that isn't closing. */
  onBackdrop?: () => void;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** A floating card over the dimmed screen, for one small job. */
export const Dialog = ({ visible, onClose, onBackdrop, children, style }: DialogProps) => {
  const { colors } = useTheme();
  return (
    <Modal visible={visible} animationType="fade" transparent statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={onBackdrop ?? onClose}
          accessible={false}
          importantForAccessibility="no"
        />
        <View
          style={[styles.dialog, { backgroundColor: colors.surface, boxShadow: `0px 26px 60px -20px ${colors.cardShadow}` }, style]}
        >
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

interface PageProps extends HeadProps {
  visible: boolean;
  children: React.ReactNode;
  /** Pinned under the content, clear of the home indicator. */
  footer?: React.ReactNode;
}

/** A full-height sheet, for lists and long forms. */
export const SheetPage = ({ visible, children, footer, ...head }: PageProps) => {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={head.onClose}>
      <View style={[styles.page, { backgroundColor: colors.surface }]}>
        {/* iOS page sheets already start below the status bar; Android's fill the screen. */}
        <View style={[styles.pageHead, { paddingTop: Platform.OS === 'ios' ? 20 : top + 14 }]}>
          <SheetHead {...head} />
        </View>
        <View style={styles.pageBody}>{children}</View>
        {footer ? (
          <View style={[styles.footer, { borderTopColor: colors.border, paddingBottom: Math.max(bottom, 14) }]}>{footer}</View>
        ) : null}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 16 },
  headText: { flex: 1, paddingTop: 5 },
  title: { fontSize: 20, lineHeight: 25, fontWeight: '700', letterSpacing: -0.3 },
  note: { fontSize: 14, lineHeight: 20, marginTop: 4 },
  close: { borderRadius: 18 },
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(14, 10, 38, 0.55)' },
  dialog: { width: '100%', maxWidth: 440, maxHeight: '86%', borderRadius: 28, padding: 20 },
  page: { flex: 1 },
  pageHead: { paddingHorizontal: 18 },
  pageBody: { flex: 1 },
  footer: { flexDirection: 'row', gap: 10, borderTopWidth: 1, paddingHorizontal: 18, paddingTop: 14 },
});
