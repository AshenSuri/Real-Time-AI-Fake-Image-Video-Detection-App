/**
 * ConfirmModalContext: global modern modal for alerts and confirmations.
 * Replaces native Alert with themed, interactive dialog.
 */

import React, { createContext, useCallback, useContext, useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';

export type ConfirmButton = {
  text: string;
  onPress?: () => void;
  style?: 'default' | 'destructive' | 'cancel';
};

export type ConfirmConfig = {
  title: string;
  message: string;
  buttons: ConfirmButton[];
};

type ContextValue = {
  showConfirm: (config: ConfirmConfig) => void;
  hideConfirm: () => void;
};

const Context = createContext<ContextValue | null>(null);

export function useConfirmModal(): ContextValue {
  const ctx = useContext(Context);
  if (!ctx) throw new Error('useConfirmModal must be used within ConfirmModalProvider');
  return ctx;
}

export function ConfirmModalProvider({ children }: { children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [config, setConfig] = useState<ConfirmConfig | null>(null);

  const hideConfirm = useCallback(() => {
    setVisible(false);
    setConfig(null);
  }, []);

  const showConfirm = useCallback((next: ConfirmConfig) => {
    setConfig(next);
    setVisible(true);
  }, []);

  const handlePress = useCallback(
    (button: ConfirmButton) => {
      hideConfirm();
      button.onPress?.();
    },
    [hideConfirm]
  );

  return (
    <Context.Provider value={{ showConfirm, hideConfirm }}>
      {children}
      {config && (
        <ConfirmModal
          visible={visible}
          title={config.title}
          message={config.message}
          buttons={config.buttons}
          onPressButton={handlePress}
          onRequestClose={hideConfirm}
        />
      )}
    </Context.Provider>
  );
}
