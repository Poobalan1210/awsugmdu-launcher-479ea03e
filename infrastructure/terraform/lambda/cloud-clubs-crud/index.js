const { withAccess } = require('./shared/access');
const { groupApi } = require('./shared/groups');

exports.handler = withAccess('cloud-clubs', groupApi(process.env.CLOUD_CLUBS_TABLE_NAME || 'awsug-cloud_clubs', {
  path: 'cloud-clubs',
  label: 'Cloud Club',
  one: 'club',
  many: 'cloudClubs',
  idField: 'clubId',
  lead: 'clubLead',
  activity: 'club_task_approved',
  userId: 'cloudClubId',
  userFlag: 'isCloudClub',
  role: 'champ',
  page: '/cloud-clubs',
}));
