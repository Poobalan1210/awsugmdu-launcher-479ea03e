// Colleges and cloud clubs work the same way: each has a lead, members, tasks to
// complete, events and points of its own. lib/colleges.ts and lib/cloudClubs.ts
// are this with each one's address and names.
import { callApi, readList } from './api';

export interface GroupTask {
  id: string;
  title: string;
  description: string;
  points: number;
  category: 'onboarding' | 'learning' | 'community' | 'event' | 'special';
  isPredefined: boolean;
  isDefault?: boolean; // If true, applies to every college or club
  order?: number;
}

export interface GroupTaskCompletion {
  taskId: string;
  completedAt: string;
  bonusPoints?: number;
  taskPoints?: number;
}

export interface GroupTaskSubmission {
  id: string;
  collegeId?: string;
  clubId?: string;
  taskId: string;
  submittedBy: string;
  submittedByName: string;
  comments: string;
  fileUrl?: string;
  fileName?: string;
  submittedAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'needs_revision';
  reviewedBy?: string;
  reviewedAt?: string;
  reviewComments?: string;
  pointsAwarded?: number;
}

export interface GroupPointActivity {
  id: string;
  points: number;
  reason: string;
  awardedAt: string;
  date?: string;
}

export interface GroupEvent {
  id: string;
  title: string;
  description: string;
  date: string;
  type: 'workshop' | 'webinar' | 'meetup' | 'hackathon';
  attendees: number;
  pointsAwarded: number;
  status: 'upcoming' | 'completed' | 'cancelled';
}

export interface Group {
  id: string;
  name: string;
  shortName: string;
  location: string;
  totalPoints: number;
  rank: number;
  joinedDate: string;
  completedTasks: GroupTaskCompletion[];
  hostedEvents: GroupEvent[];
  members: string[];
  /** Tasks for this one only, on top of the default tasks. */
  assignedTaskIds?: string[];
  logo?: string;
  pointActivities?: GroupPointActivity[];
  createdAt?: string;
  updatedAt?: string;
}

export type GroupTaskData = Pick<GroupTask, 'title' | 'description' | 'points'> & { category: string; order: number; isDefault: boolean };

export function groupApi<G extends Group>(base: '/colleges' | '/cloud-clubs', listField: string) {
  const send = <T,>(method: string, path: string, body?: unknown) =>
    callApi<T>(`${base}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  return {
    list: async (): Promise<G[]> => (await readList<Record<string, G[]>>(base))[listField] ?? [],
    get: (id: string) => callApi<G>(`${base}/${id}`),
    create: (data: Pick<Group, 'id' | 'name' | 'shortName' | 'location'> & Partial<G>) => send('POST', '', data),
    update: (id: string, data: Partial<G>) => send('PUT', `/${id}`, data),
    remove: (id: string) => send('DELETE', `/${id}`),
    /** Add to the points as they are now, so two people doing it at once both count. */
    awardPoints: (id: string, points: number, reason: string) => send('PUT', `/${id}`, { addPoints: { points, reason } }),
    completeTask: (id: string, taskId: string, bonusPoints?: number, taskPoints?: number) =>
      send('POST', `/${id}/tasks`, { taskId, bonusPoints, taskPoints }),
    assignTasks: (id: string, taskIds: string[]) => send('POST', `/${id}/assign-tasks`, { taskIds }),

    listTasks: async () => (await readList<{ tasks?: GroupTask[] }>(`${base}/tasks`)).tasks ?? [],
    createTask: (data: GroupTaskData) => send('POST', '/tasks', data),
    updateTask: (taskId: string, data: GroupTaskData) => send('PUT', `/tasks/${taskId}`, data),
    removeTask: (taskId: string) => send('DELETE', `/tasks/${taskId}`),

    submitTask: (id: string, taskId: string, data: { comments: string; submittedByName: string; fileUrl?: string; fileName?: string }) =>
      send('POST', `/${id}/tasks/${taskId}/submit`, data),
    /** Organisers and volunteers see every submission; members see their own group's. */
    listSubmissions: async () => (await callApi<{ submissions?: GroupTaskSubmission[] }>(`${base}/submissions`)).submissions ?? [],
    reviewSubmission: (submissionId: string, status: 'approved' | 'rejected' | 'needs_revision', reviewComments?: string, pointsAwarded?: number) =>
      send('POST', `/submissions/${submissionId}/review`, { status, reviewComments, pointsAwarded }),
  };
}
export type GroupApi = ReturnType<typeof groupApi>;
