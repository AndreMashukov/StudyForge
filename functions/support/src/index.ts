import '@study-forge/backend-core/lib/firebase-global-options';
import { initializeApp } from 'firebase-admin/app';

initializeApp();

export {
  accountSnapshotFromBilling,
  accountSnapshotFromUsage,
  accountSnapshotFromUser,
  supportCommandCdc,
  supportLeanProject,
  supportTicketLeanProject,
} from './support-cdc';
