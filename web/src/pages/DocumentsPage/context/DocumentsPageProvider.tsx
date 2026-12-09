import React from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { DocumentsPageContext } from './DocumentsPageContext';
import { useDocumentsPageHandlers } from './hooks/useDocumentsPageHandlers';
import { useDocumentsPageEffects } from './hooks/useDocumentsPageEffects';

interface IDocumentsPageProvider {
  children: React.ReactNode;
}

const AccountDocumentsPageProvider = ({ children }: IDocumentsPageProvider) => {
  const contextValue = useDocumentsPageHandlers();
  useDocumentsPageEffects({ handlers: contextValue.handlers });

  return (
    <DocumentsPageContext.Provider value={contextValue}>
      {children}
    </DocumentsPageContext.Provider>
  );
};

export const DocumentsPageProvider = ({ children }: IDocumentsPageProvider) => {
  const { user } = useAuth();

  return (
    <AccountDocumentsPageProvider key={user?.uid}>
      {children}
    </AccountDocumentsPageProvider>
  );
};
