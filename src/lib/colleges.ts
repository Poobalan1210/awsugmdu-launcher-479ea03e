import { groupApi, type Group, type GroupTask, type GroupEvent, type GroupTaskCompletion } from './groups';

export type CollegeTask = GroupTask;
export type CollegeEvent = GroupEvent;
export type CollegeTaskCompletion = GroupTaskCompletion;
export interface College extends Group {
  champsLead: string;
  champsLeadId?: string;
}

export const collegeApi = groupApi<College>('/colleges', 'colleges');
export const {
  list: getAllColleges,
  get: getCollege,
  create: createCollege,
  update: updateCollege,
  remove: deleteCollege,
  awardPoints: awardCollegePoints,
  completeTask,
  assignTasks: assignTasksToCollege,
  listTasks: getAllCollegeTasks,
  createTask: createCollegeTask,
  updateTask: updateCollegeTask,
  removeTask: deleteCollegeTask,
} = collegeApi;
