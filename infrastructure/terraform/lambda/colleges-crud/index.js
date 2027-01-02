const { withAccess } = require('./shared/access');
const { groupApi } = require('./shared/groups');

exports.handler = withAccess('colleges', groupApi(process.env.COLLEGES_TABLE_NAME || 'awsug-colleges', {
  path: 'colleges',
  label: 'College',
  one: 'college',
  many: 'colleges',
  idField: 'collegeId',
  lead: 'champsLead',
  activity: 'college_task_approved',
  userId: 'champCollegeId',
  userFlag: 'isCollegeChamp',
  role: 'champ',
  page: '/college-champs',
}));
