import { groupApi, type Group, type GroupTask, type GroupEvent, type GroupTaskCompletion } from './groups';

export type CloudClubTask = GroupTask;
export type CloudClubEvent = GroupEvent;
export type CloudClubTaskCompletion = GroupTaskCompletion;
export interface CloudClub extends Group {
  clubLead: string;
  clubLeadId?: string;
}

export const cloudClubApi = groupApi<CloudClub>('/cloud-clubs', 'cloudClubs');
export const {
  list: getAllCloudClubs,
  get: getCloudClub,
  create: createCloudClub,
  update: updateCloudClub,
  remove: deleteCloudClub,
  awardPoints: awardCloudClubPoints,
  completeTask: completeClubTask,
  assignTasks: assignTasksToClub,
  listTasks: getAllCloudClubTasks,
  createTask: createCloudClubTask,
  updateTask: updateCloudClubTask,
  removeTask: deleteCloudClubTask,
} = cloudClubApi;
