import { hasDevanagari } from '@smriti/tokens/ui';
import { Text, useTheme, useUI } from '@smriti/ui-native';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

/**
 * A labelled text field on theme tokens. It takes the full TextInput props (autoComplete,
 * autoCorrect, testID on the input) that the ui-native TextField contract does not; the text uses
 * the same `body` type token as TextField, with the Devanagari line height for Hindi.
 */
export function Field({ label, hideLabel, error, style, ...input }: TextInputProps & { label: string; hideLabel?: boolean; error?: string | null }) {
  const theme = useTheme();
  const { locale } = useUI();
  const script = hasDevanagari(`${input.value ?? ''}${input.placeholder ?? ''}`) || locale === 'hi' ? 'devanagari' : 'latin';
  return (
    <View style={styles.root}>
      {hideLabel ? null : <Text variant="label">{label}</Text>}
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.colors.inkMuted}
        style={[theme.type[script].body, styles.input, { backgroundColor: theme.colors.surfaceSunken, color: theme.colors.ink, borderRadius: theme.radius.md, borderColor: error ? theme.colors.error : theme.colors.line }, style]}
        {...input}
      />
      {error ? (
        <View accessibilityLiveRegion="polite">
          <Text variant="caption" tone="error">
            {error}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  input: { minHeight: 52, paddingHorizontal: 16, paddingVertical: 12, borderWidth: 1 },
});
