import * as React from 'react';
import { useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Plus, Calendar, Users, CheckCircle, Award, Edit, Trash2, Upload, Check, ChevronDown, GraduationCap, Trophy, ListTodo, ClipboardCheck, Target, UserCog, Loader2 } from 'lucide-react';
import { User as UserType } from '@/lib/types';
import { uploadFileToS3 } from '@/lib/s3Upload';
import { getAllUsers } from '@/lib/userProfile';
import { College, CollegeTask, collegeApi, awardCollegePoints } from '@/lib/colleges';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { TaskSubmissionsPanel } from '@/components/groups/TaskSubmissionsPanel';
import { confirmAction } from '@/lib/confirm';

// ================== COLLEGE CHAMPS MANAGEMENT ==================

// Create/Edit Task Dialog
function CreateTaskDialog({ task, onClose, onSuccess }: { task?: CollegeTask; onClose?: () => void; onSuccess?: () => void }) {
  const [open, setOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    title: task?.title || '',
    description: task?.description || '',
    points: task?.points || 100,
    category: task?.category || 'learning' as CollegeTask['category'],
    order: task?.order || 1,
    isDefault: task?.isDefault || false
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      if (task) {
        // Update existing task
        const { updateCollegeTask } = await import('@/lib/colleges');
        await updateCollegeTask(task.id, formData);
        toast.success('Task updated successfully!');
      } else {
        // Create new task
        const { createCollegeTask } = await import('@/lib/colleges');
        await createCollegeTask(formData);
        toast.success('Task created successfully!');
      }

      setOpen(false);
      onClose?.();
      onSuccess?.();
    } catch (error) {
      console.error('Error saving task:', error);
      toast.error('Failed to save task');
    } finally {
      setIsSubmitting(false);
    }
  };

  const categoryOptions: { value: CollegeTask['category']; label: string; color: string }[] = [
    { value: 'onboarding', label: 'Onboarding', color: 'bg-blue-500' },
    { value: 'learning', label: 'Learning', color: 'bg-green-500' },
    { value: 'community', label: 'Community', color: 'bg-purple-500' },
    { value: 'event', label: 'Event', color: 'bg-amber-500' },
    { value: 'special', label: 'Special', color: 'bg-pink-500' }
  ];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {task ? (
          <Button variant="ghost" size="sm" className="gap-1" aria-label={`Edit ${task.title}`}>
            <Edit className="h-4 w-4" />
          </Button>
        ) : (
          <Button className="gap-2">
            <Plus className="h-4 w-4" />
            Create Task
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{task ? 'Edit Task' : 'Create New Task'}</DialogTitle>
          <DialogDescription>
            {task ? 'Update the task details.' : 'Create a new predefined task for colleges to complete.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>Task Title</Label>
            <Input
              placeholder="e.g., Host First Workshop"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              required
            />
          </div>
          <div className="space-y-2">
            <Label>Description</Label>
            <Textarea
              rows={3}
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder="Describe what needs to be done to complete this task..."
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Points</Label>
              <Input
                type="number"
                value={formData.points}
                onChange={(e) => setFormData({ ...formData, points: Number(e.target.value) })}
                min={10}
                max={1000}
                required
              />
            </div>
            <div className="space-y-2">
              <Label>Order</Label>
              <Input
                type="number"
                value={formData.order}
                onChange={(e) => setFormData({ ...formData, order: Number(e.target.value) })}
                min={1}
                required
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Category</Label>
            <Select
              value={formData.category}
              onValueChange={(value: CollegeTask['category']) =>
                setFormData({ ...formData, category: value })
              }
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {categoryOptions.map(cat => (
                  <SelectItem key={cat.value} value={cat.value}>
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full ${cat.color}`} />
                      {cat.label}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>Default Task</Label>
                <p className="text-xs text-muted-foreground">
                  Available to all colleges automatically
                </p>
              </div>
              <Switch
                checked={formData.isDefault}
                onCheckedChange={(checked) => setFormData({ ...formData, isDefault: checked })}
              />
            </div>
          </div>
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : task ? 'Update Task' : 'Create Task'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Assign Tasks to College Dialog
function AssignTasksDialog({ college, onSuccess }: { college: College; onSuccess: () => void }) {
  const [open, setOpen] = useState(false);
  const [selectedTasks, setSelectedTasks] = useState<string[]>(college.assignedTaskIds || []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [allTasks, setAllTasks] = useState<CollegeTask[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Fetch tasks when dialog opens
  useEffect(() => {
    if (open) {
      fetchTasks();
    }
  }, [open]);

  const fetchTasks = async () => {
    setIsLoading(true);
    try {
      const { getAllCollegeTasks } = await import('@/lib/colleges');
      const tasks = await getAllCollegeTasks();
      setAllTasks(tasks);

      // Filter out any assigned task IDs that no longer exist or are now default
      const validAssignedTasks = (college.assignedTaskIds || []).filter(taskId => {
        const task = tasks.find(t => t.id === taskId);
        return task && !task.isDefault;
      });
      setSelectedTasks(validAssignedTasks);
    } catch (error) {
      console.error('Error fetching tasks:', error);
      toast.error('Failed to load tasks');
    } finally {
      setIsLoading(false);
    }
  };

  // Get non-default tasks that can be assigned
  const assignableTasks = allTasks.filter(task => !task.isDefault);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      const { assignTasksToCollege } = await import('@/lib/colleges');
      await assignTasksToCollege(college.id, selectedTasks);

      toast.success(`Tasks assigned to ${college.name}!`);
      setOpen(false);
      onSuccess();
    } catch (error) {
      console.error('Error assigning tasks:', error);
      toast.error('Failed to assign tasks');
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleTask = (taskId: string) => {
    setSelectedTasks(prev =>
      prev.includes(taskId)
        ? prev.filter(id => id !== taskId)
        : [...prev, taskId]
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1">
          <ListTodo className="h-4 w-4" />
          Assign Tasks
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Assign Tasks to {college.shortName}</DialogTitle>
          <DialogDescription>
            Select additional tasks for this college. Default tasks are automatically available to all colleges.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {isLoading ? (
            <div className="text-center py-8 text-muted-foreground">
              <p>Loading tasks...</p>
            </div>
          ) : assignableTasks.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Target className="h-12 w-12 mx-auto mb-2 opacity-50" />
              <p>No assignable tasks available.</p>
              <p className="text-sm">All tasks are marked as default.</p>
            </div>
          ) : (
            <div className="space-y-2">
              <Label>Available Tasks ({assignableTasks.length})</Label>
              <div className="space-y-2 max-h-96 overflow-y-auto border rounded-lg p-3">
                {assignableTasks.map(task => (
                  <label
                    key={task.id}
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${selectedTasks.includes(task.id)
                      ? 'bg-primary/5 border-primary'
                      : 'hover:bg-muted'
                      }`}
                  >
                    <div className="flex items-center h-5">
                      <input
                        type="checkbox"
                        checked={selectedTasks.includes(task.id)}
                        onChange={() => toggleTask(task.id)}
                        className="h-4 w-4 rounded border-gray-300"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-medium">{task.title}</span>
                        <Badge variant="outline" className="text-xs capitalize">
                          {task.category}
                        </Badge>
                        {task.isDefault && (
                          <Badge variant="secondary" className="text-xs">
                            Default
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">{task.description}</p>
                    </div>
                    <Badge className="flex-shrink-0">{task.points} pts</Badge>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedTasks.length} task(s) selected
              </p>
            </div>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              className="flex-1"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || assignableTasks.length === 0}
              className="flex-1"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Assigning...
                </>
              ) : (
                'Assign Tasks'
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Verify Task Completion Dialog
function VerifyTaskDialog({ college, task, onSuccess }: { college: College; task: CollegeTask; onSuccess: () => void }) {
  const [open, setOpen] = useState(false);
  const [bonusPoints, setBonusPoints] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleVerify = async () => {
    setIsSubmitting(true);
    try {
      const { completeTask } = await import('@/lib/colleges');
      await completeTask(college.id, task.id, bonusPoints, task.points);

      toast.success(`Task verified for ${college.name}! ${task.points + bonusPoints} points awarded.`);
      setOpen(false);
      onSuccess();
    } catch (error) {
      console.error('Error verifying task:', error);
      toast.error('Failed to verify task');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1">
          <ClipboardCheck className="h-4 w-4" />
          Mark Complete
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark Task as Complete</DialogTitle>
          <DialogDescription>
            Mark "{task.title}" as completed for {college.name}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="bg-muted/50 p-4 rounded-lg">
            <div className="flex items-center justify-between mb-2">
              <span className="font-medium">{task.title}</span>
              <Badge>{task.points} pts</Badge>
            </div>
            <p className="text-sm text-muted-foreground">{task.description}</p>
          </div>

          <div className="space-y-2">
            <Label>Bonus Points (Optional)</Label>
            <Input
              type="number"
              value={bonusPoints}
              onChange={(e) => setBonusPoints(Number(e.target.value))}
              min={0}
              max={500}
              placeholder="0"
            />
            <p className="text-xs text-muted-foreground">
              Total: {task.points + bonusPoints} points
            </p>
          </div>

          <Button onClick={handleVerify} className="w-full gap-1" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Marking Complete...
              </>
            ) : (
              <>
                <CheckCircle className="h-4 w-4" />
                Mark Complete & Award Points
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Award Adhoc Points Dialog
function AwardPointsDialog({ college, onSuccess }: { college: College; onSuccess: () => void }) {
  const [open, setOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    reason: '',
    points: 50,
    category: 'special' as CollegeTask['category']
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.reason || formData.points <= 0) {
      toast.error('Please fill in all fields');
      return;
    }

    setIsSubmitting(true);
    try {
      await awardCollegePoints(college.id, formData.points, formData.reason);

      toast.success(`${formData.points} points awarded to ${college.name}!`);
      setOpen(false);
      setFormData({ reason: '', points: 50, category: 'special' });
      onSuccess();
    } catch (error) {
      console.error('Error awarding points:', error);
      toast.error('Failed to award points');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1">
          <Award className="h-4 w-4" />
          Award Points
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Award Adhoc Points</DialogTitle>
          <DialogDescription>
            Award additional points to {college.name} for special achievements
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>Reason</Label>
            <Input
              placeholder="e.g., Outstanding participation in community event"
              value={formData.reason}
              onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Points</Label>
              <Input
                type="number"
                value={formData.points}
                onChange={(e) => setFormData({ ...formData, points: Number(e.target.value) })}
                min={10}
                max={500}
                required
              />
            </div>
            <div className="space-y-2">
              <Label>Category</Label>
              <Select
                value={formData.category}
                onValueChange={(value: CollegeTask['category']) =>
                  setFormData({ ...formData, category: value })
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="special">Special</SelectItem>
                  <SelectItem value="event">Event</SelectItem>
                  <SelectItem value="community">Community</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button type="submit" className="w-full gap-1" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Awarding...
              </>
            ) : (
              <>
                <Award className="h-4 w-4" />
                Award {formData.points} Points
              </>
            )}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Create College Dialog
function CreateCollegeDialog({ isOpen, onOpenChange, onSuccess, allUsers = [] }: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
  allUsers?: UserType[];
}) {
  const [formData, setFormData] = useState({
    id: '',
    name: '',
    shortName: '',
    location: '',
    champsLeadId: '',
    logo: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith('image/')) {
      toast.error('Please upload an image file');
      return;
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image size must be less than 5MB');
      return;
    }

    setUploadingLogo(true);
    try {
      const logoUrl = await uploadFileToS3(file, 'college-logos');
      setFormData({ ...formData, logo: logoUrl });
      toast.success('Logo uploaded successfully');
    } catch (error) {
      console.error('Error uploading logo:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to upload logo');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.name || !formData.shortName || !formData.location || !formData.champsLeadId) {
      toast.error('Please fill in all required fields');
      return;
    }

    setIsSubmitting(true);
    try {
      const { createCollege } = await import('@/lib/colleges');

      // Get the selected user's name
      const selectedUser = allUsers.find(u => u.id === formData.champsLeadId);
      if (!selectedUser) {
        toast.error('Selected champs lead not found');
        return;
      }

      // Generate ID from short name if not provided
      const collegeId = formData.id || `college-${formData.shortName.toLowerCase().replace(/\s+/g, '-')}`;

      await createCollege({
        id: collegeId,
        name: formData.name,
        shortName: formData.shortName,
        location: formData.location,
        champsLead: selectedUser.name,
        champsLeadId: formData.champsLeadId,
        logo: formData.logo || undefined,
      });

      toast.success(`${formData.name} has been created`);

      // Reset form
      setFormData({
        id: '',
        name: '',
        shortName: '',
        location: '',
        champsLeadId: '',
        logo: '',
      });

      onOpenChange(false);
      onSuccess();
    } catch (error) {
      console.error('Error creating college:', error);
      toast.error('Failed to create college');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button className="gap-2">
          <Plus className="h-4 w-4" />
          Add College
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add New College</DialogTitle>
          <DialogDescription>
            Create a new college in the Champs program
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">College Name *</Label>
            <Input
              id="name"
              placeholder="e.g., Indian Institute of Technology Delhi"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="shortName">Short Name *</Label>
            <Input
              id="shortName"
              placeholder="e.g., IIT Delhi"
              value={formData.shortName}
              onChange={(e) => setFormData({ ...formData, shortName: e.target.value })}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="location">Location *</Label>
            <Input
              id="location"
              placeholder="e.g., New Delhi"
              value={formData.location}
              onChange={(e) => setFormData({ ...formData, location: e.target.value })}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="champsLead">Champs Lead *</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  className="w-full justify-between"
                >
                  {formData.champsLeadId ? (
                    <div className="flex items-center gap-2">
                      <Avatar className="h-6 w-6">
                        <AvatarImage src={allUsers.find(u => u.id === formData.champsLeadId)?.avatar} />
                        <AvatarFallback>
                          {allUsers.find(u => u.id === formData.champsLeadId)?.name.charAt(0)}
                        </AvatarFallback>
                      </Avatar>
                      <span>{allUsers.find(u => u.id === formData.champsLeadId)?.name}</span>
                    </div>
                  ) : (
                    "Select a champs lead"
                  )}
                  <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-full p-0" align="start">
                <Command>
                  <CommandInput placeholder="Search users..." />
                  <CommandList>
                    <CommandEmpty>No user found.</CommandEmpty>
                    <CommandGroup>
                      {allUsers.map((user) => (
                        <CommandItem
                          key={user.id}
                          value={`${user.name} ${user.email}`}
                          onSelect={() => {
                            setFormData({ ...formData, champsLeadId: user.id });
                          }}
                        >
                          <div className="flex items-center gap-2 w-full">
                            <Avatar className="h-8 w-8">
                              <AvatarImage src={user.avatar} />
                              <AvatarFallback>{user.name.charAt(0)}</AvatarFallback>
                            </Avatar>
                            <div className="flex-1">
                              <div className="font-medium">{user.name}</div>
                              <div className="text-xs text-muted-foreground">{user.email}</div>
                            </div>
                            {formData.champsLeadId === user.id && (
                              <Check className="h-4 w-4" />
                            )}
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            <p className="text-xs text-muted-foreground">
              The selected user will be automatically added as a member
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="logo">College Logo</Label>
            <div className="flex items-center gap-2">
              {formData.logo && (
                <img
                  src={formData.logo}
                  alt="College logo preview"
                  className="h-16 w-16 rounded-lg object-cover border"
                />
              )}
              <div className="flex-1">
                <Input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleLogoUpload}
                  disabled={uploadingLogo}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingLogo}
                  className="w-full"
                >
                  {uploadingLogo ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Uploading...
                    </>
                  ) : (
                    <>
                      <Upload className="mr-2 h-4 w-4" />
                      {formData.logo ? 'Change Logo' : 'Upload Logo'}
                    </>
                  )}
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Upload a college logo (max 5MB, JPG/PNG)
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || uploadingLogo}>
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                'Create College'
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Change Champs Lead Dialog
function ChangeLeadDialog({ college, allUsers, onSuccess }: {
  college: College;
  allUsers: UserType[];
  onSuccess: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>(
    college.champsLeadId ? [college.champsLeadId] : []
  );
  const [searchQuery, setSearchQuery] = useState('');

  const toggleUser = (userId: string) => {
    setSelectedUserIds(prev =>
      prev.includes(userId) ? [] : [userId]
    );
  };

  const filteredUsers = allUsers.filter(user =>
    user.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    user.email.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleChangeLead = async () => {
    if (selectedUserIds.length === 0) {
      toast.error('Please select a lead');
      return;
    }

    setIsSubmitting(true);
    try {
      const { updateCollege } = await import('@/lib/colleges');
      const selectedUsers = allUsers.filter(u => selectedUserIds.includes(u.id));

      if (selectedUsers.length === 0) {
        toast.error('Selected users not found');
        return;
      }

      // Use the first selected user as the primary lead
      const primaryLead = selectedUsers[0];
      const leadNames = selectedUsers.map(u => u.name).join(', ');

      await updateCollege(college.id, {
        champsLeadId: primaryLead.id,
        champsLead: leadNames
      });

      toast.success(`Champs lead updated for ${college.name}`);
      setOpen(false);
      onSuccess();
    } catch (error) {
      console.error('Error changing lead:', error);
      toast.error('Failed to change champs lead');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1">
          <UserCog className="h-4 w-4" />
          Change Lead
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Change Champs Lead</DialogTitle>
          <DialogDescription>
            Select a champs lead for {college.name}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Current Lead */}
          <div className="p-3 rounded-lg bg-muted/30">
            <Label className="text-xs text-muted-foreground mb-2 block">Current Lead</Label>
            <p className="text-sm font-medium">{college.champsLead}</p>
          </div>

          {/* Select New Leads */}
          <div className="space-y-2">
            <Label>Select Lead</Label>

            {/* Search Input */}
            <Input
              placeholder="Search users..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="mb-2"
            />

            {/* User List */}
            <div className="border rounded-lg max-h-[300px] overflow-y-auto">
              {filteredUsers.length === 0 ? (
                <div className="p-4 text-center text-sm text-muted-foreground">
                  No users found
                </div>
              ) : (
                filteredUsers.map((user) => {
                  const isSelected = selectedUserIds.includes(user.id);
                  return (
                    <div
                      key={user.id}
                      onClick={() => toggleUser(user.id)}
                      className={`flex items-center gap-3 p-3 cursor-pointer hover:bg-muted/50 transition-colors ${isSelected ? 'bg-primary/10' : ''
                        }`}
                    >
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${isSelected ? 'border-primary' : 'border-muted-foreground'
                        }`}>
                        {isSelected && <div className="w-2.5 h-2.5 rounded-full bg-primary" />}
                      </div>
                      <Avatar className="h-8 w-8">
                        <AvatarImage src={user.avatar} />
                        <AvatarFallback>{user.name.charAt(0)}</AvatarFallback>
                      </Avatar>
                      <div className="flex-1">
                        <div className="font-medium text-sm">{user.name}</div>
                        <div className="text-xs text-muted-foreground">{user.email}</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button onClick={handleChangeLead} disabled={isSubmitting || selectedUserIds.length === 0}>
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Updating...
                </>
              ) : (
                `Update Lead${selectedUserIds.length > 1 ? 's' : ''}`
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// College Management Card
function CollegeManagementCard({ college, onDelete, onUpdate, allUsers, allTasks }: {
  allTasks: CollegeTask[];
  college: College;
  onDelete: () => void;
  onUpdate: () => void;
  allUsers: UserType[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [showAllPending, setShowAllPending] = useState(false);
  const completedTaskIds = college.completedTasks.map(t => t.taskId);
  // Everyone's default tasks, and the ones given to this college.
  const collegeTasks = allTasks.filter(t => t.isDefault || college.assignedTaskIds?.includes(t.id));
  const pendingTasks = collegeTasks.filter(t => !completedTaskIds.includes(t.id));
  const completedTasks = collegeTasks.filter(t => completedTaskIds.includes(t.id));

  const lead = college.champsLeadId ? allUsers.find(u => u.id === college.champsLeadId) || null : null;

  const getCategoryColor = (category: string) => {
    switch (category) {
      case 'onboarding': return 'bg-blue-500/10 text-blue-600 border-blue-500/30';
      case 'learning': return 'bg-green-500/10 text-green-600 border-green-500/30';
      case 'community': return 'bg-purple-500/10 text-purple-600 border-purple-500/30';
      case 'event': return 'bg-amber-500/10 text-amber-600 border-amber-500/30';
      case 'special': return 'bg-pink-500/10 text-pink-600 border-pink-500/30';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <Card className="glass-card overflow-hidden">
        <CardContent className="p-4">
          {/* Header */}
          <div className="flex items-center gap-4 mb-4 flex-wrap">
            {college.logo ? (
              <img
                src={college.logo}
                alt={`${college.name} logo`}
                className="w-12 h-12 rounded-xl object-cover shadow-lg"
              />
            ) : (
              <div
                className="w-12 h-12 rounded-xl flex items-center justify-center bg-gradient-to-br from-primary to-primary/70 text-white font-bold text-lg shadow-lg"
              >
                #{college.rank}
              </div>
            )}
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-1">
                <h3 className="font-semibold">{college.name}</h3>
                <Badge variant="outline" className="text-xs">{college.shortName}</Badge>
              </div>
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Trophy className="h-3 w-3" />
                  {college.totalPoints} pts
                </span>
                <span className="flex items-center gap-1">
                  <Target className="h-3 w-3" />
                  {completedTasks.length}/{collegeTasks.length} tasks
                </span>
                <span className="flex items-center gap-1">
                  <Users className="h-3 w-3" />
                  {college.members.length} members
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <AssignTasksDialog college={college} onSuccess={onUpdate} />
              <AwardPointsDialog college={college} onSuccess={onUpdate} />
              <ChangeLeadDialog college={college} allUsers={allUsers} onSuccess={onUpdate} />
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Delete ${college.name}`}
                onClick={onDelete}
                className="text-destructive hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`${expanded ? 'Hide' : 'Show'} details of ${college.name}`}
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
              </Button>
            </div>
          </div>

          {/* Lead Info */}
          {lead && (
            <div className="flex items-center gap-2 p-2 rounded-lg bg-muted/30 mb-4">
              <Avatar className="h-8 w-8">
                <AvatarImage src={lead.avatar} />
                <AvatarFallback>{lead.name.charAt(0)}</AvatarFallback>
              </Avatar>
              <div>
                <p className="text-sm font-medium">{lead.name}</p>
                <p className="text-xs text-muted-foreground">Champs Lead</p>
              </div>
            </div>
          )}

          {/* Expanded Content */}
          {expanded && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="border-t pt-4 mt-4 space-y-4"
            >
              {/* Pending Tasks */}
              {pendingTasks.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold mb-3 flex items-center gap-2">
                    <ListTodo className="h-4 w-4 text-amber-500" />
                    Pending Tasks ({pendingTasks.length})
                  </h4>
                  <div className="space-y-2">
                    {(showAllPending ? pendingTasks : pendingTasks.slice(0, 3)).map(task => (
                      <div key={task.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/30">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center text-sm font-medium">
                            {task.order}
                          </div>
                          <div>
                            <p className="text-sm font-medium">{task.title}</p>
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className={`text-xs ${getCategoryColor(task.category)}`}>
                                {task.category}
                              </Badge>
                              <span className="text-xs text-muted-foreground">{task.points} pts</span>
                            </div>
                          </div>
                        </div>
                        <VerifyTaskDialog college={college} task={task} onSuccess={onUpdate} />
                      </div>
                    ))}
                    {pendingTasks.length > 3 && (
                      <Button variant="ghost" size="sm" className="w-full" aria-expanded={showAllPending} onClick={() => setShowAllPending(!showAllPending)}>
                        {showAllPending ? 'Show fewer' : `Show ${pendingTasks.length - 3} more pending tasks`}
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* Completed Tasks */}
              {completedTasks.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold mb-3 flex items-center gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500" />
                    Completed Tasks ({completedTasks.length})
                  </h4>
                  <div className="space-y-2">
                    {completedTasks.map(task => {
                      const completion = college.completedTasks.find(t => t.taskId === task.id);
                      return (
                        <div key={task.id} className="flex items-center justify-between p-3 rounded-lg bg-green-500/5 border border-green-500/20">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-green-500/20 flex items-center justify-center">
                              <CheckCircle className="h-4 w-4 text-green-500" />
                            </div>
                            <div>
                              <p className="text-sm font-medium">{task.title}</p>
                              <div className="flex items-center gap-2">
                                <Badge variant="outline" className={`text-xs ${getCategoryColor(task.category)}`}>
                                  {task.category}
                                </Badge>
                                <span className="text-xs text-muted-foreground">
                                  {task.points + (completion?.bonusPoints || 0)} pts
                                  {completion?.bonusPoints && completion.bonusPoints > 0 && (
                                    <span className="text-green-500"> (+{completion.bonusPoints} bonus)</span>
                                  )}
                                </span>
                              </div>
                            </div>
                          </div>
                          <Badge variant="secondary" className="text-xs">
                            Completed
                          </Badge>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Hosted Events */}
              {college.hostedEvents.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold mb-3 flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-blue-500" />
                    Hosted Events ({college.hostedEvents.length})
                  </h4>
                  <div className="space-y-2">
                    {college.hostedEvents.map(event => (
                      <div key={event.id} className="flex items-center justify-between p-3 rounded-lg bg-blue-500/5 border border-blue-500/20">
                        <div>
                          <p className="text-sm font-medium">{event.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {format(parseISO(event.date), 'MMM d, yyyy')} • {event.attendees} attendees
                          </p>
                        </div>
                        <Badge variant="outline">{event.pointsAwarded} pts</Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}

// College Champs Tab Content
export function CollegeChampsTab() {
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState('');
  const [colleges, setColleges] = useState<College[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [allUsers, setAllUsers] = useState<UserType[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [allTasks, setAllTasks] = useState<CollegeTask[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(true);

  // Fetch colleges from API
  useEffect(() => {
    fetchColleges();
    fetchUsers();
    fetchTasks();
  }, []);

  const fetchUsers = async () => {
    setLoadingUsers(true);
    try {
      const fetchedUsers = await getAllUsers();
      setAllUsers(fetchedUsers);
    } catch (error) {
      console.error('Error fetching users:', error);
      toast.error("The member list couldn't be loaded. Refresh the page to try again.");
    } finally {
      setLoadingUsers(false);
    }
  };

  const fetchTasks = async () => {
    try {
      setLoadingTasks(true);
      const { getAllCollegeTasks } = await import('@/lib/colleges');
      const tasks = await getAllCollegeTasks();
      setAllTasks(tasks);
    } catch (error) {
      console.error('Error fetching tasks:', error);
      toast.error('Failed to load tasks');
    } finally {
      setLoadingTasks(false);
    }
  };

  const fetchColleges = async () => {
    try {
      setIsLoading(true);
      const { getAllColleges } = await import('@/lib/colleges');
      const data = await getAllColleges();
      setColleges(data);
    } catch (error) {
      console.error('Error fetching colleges:', error);
      toast.error('Failed to load colleges');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteCollege = async (collegeId: string, collegeName: string) => {
    if (!await confirmAction({ title: `Delete ${collegeName}?`, description: "This can't be undone.", confirmLabel: 'Delete', destructive: true })) {
      return;
    }

    try {
      const { deleteCollege } = await import('@/lib/colleges');
      await deleteCollege(collegeId);
      toast.success(`${collegeName} has been deleted`);
      fetchColleges();
    } catch (error) {
      console.error('Error deleting college:', error);
      toast.error('Failed to delete college');
    }
  };

  const handleDeleteTask = async (taskId: string, taskTitle: string) => {
    if (!await confirmAction({ title: `Delete "${taskTitle}"?`, description: "This can't be undone.", confirmLabel: 'Delete', destructive: true })) {
      return;
    }

    try {
      const { deleteCollegeTask } = await import('@/lib/colleges');
      await deleteCollegeTask(taskId);
      toast.success('Task deleted successfully');
      fetchTasks();
    } catch (error) {
      console.error('Error deleting task:', error);
      toast.error('Failed to delete task');
    }
  };

  const sortedColleges = [...colleges].sort((a, b) => a.rank - b.rank);
  const filteredColleges = sortedColleges.filter(c =>
    c.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    c.shortName?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const totalColleges = colleges.length;
  const totalPoints = colleges.reduce((sum, c) => sum + (c.totalPoints || 0), 0);
  const totalCompletedTasks = colleges.reduce((sum, c) => sum + (c.completedTasks?.length || 0), 0);

  return (
    <div className="space-y-6">
      {/* Task Submissions Review */}
      <Card className="glass-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Upload className="h-5 w-5 text-primary" />
            Task Submissions
          </CardTitle>
          <CardDescription>Review and approve task submissions from college captains</CardDescription>
        </CardHeader>
        <CardContent>
          <TaskSubmissionsPanel
            api={collegeApi}
            onSubmissionReviewed={fetchColleges}
            onLoaded={(list) => queryClient.setQueryData(['admin-college-submissions'], list)}
          />
        </CardContent>
      </Card>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-primary">{totalColleges}</div>
            <p className="text-sm text-muted-foreground">Total Colleges</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-amber-500">{allTasks.length}</div>
            <p className="text-sm text-muted-foreground">Predefined Tasks</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-green-500">{totalCompletedTasks}</div>
            <p className="text-sm text-muted-foreground">Tasks Completed</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-blue-500">{totalPoints.toLocaleString()}</div>
            <p className="text-sm text-muted-foreground">Total Points Awarded</p>
          </CardContent>
        </Card>
      </div>

      {/* Task Management */}
      <Card className="glass-card">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ListTodo className="h-5 w-5 text-primary" />
                Predefined Tasks
              </CardTitle>
              <CardDescription>Manage tasks that colleges need to complete</CardDescription>
            </div>
            <CreateTaskDialog onSuccess={fetchTasks} />
          </div>
        </CardHeader>
        <CardContent>
          {loadingTasks ? (
            <div className="text-center py-8">
              <Loader2 className="h-8 w-8 animate-spin mx-auto text-primary" />
              <p className="text-sm text-muted-foreground mt-2">Loading tasks...</p>
            </div>
          ) : allTasks.length === 0 ? (
            <div className="text-center py-8">
              <ListTodo className="h-12 w-12 mx-auto text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground mt-2">No tasks found</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {allTasks.sort((a, b) => (a.order || 0) - (b.order || 0)).map(task => (
                <div key={task.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/30">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-sm font-medium text-primary">
                      {task.order}
                    </div>
                    <div>
                      <p className="text-sm font-medium">{task.title}</p>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-xs capitalize">{task.category}</Badge>
                        <span className="text-xs text-muted-foreground">{task.points} pts</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <CreateTaskDialog task={task} onSuccess={fetchTasks} />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      aria-label={`Delete ${task.title}`}
                      onClick={() => handleDeleteTask(task.id, task.title)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* College Management */}
      <Card className="glass-card">
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="h-5 w-5 text-primary" />
                College Management
              </CardTitle>
              <CardDescription>Track progress and manage colleges</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Input
                placeholder="Search colleges..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="max-w-xs"
              />
              <CreateCollegeDialog
                isOpen={isCreateDialogOpen}
                onOpenChange={setIsCreateDialogOpen}
                onSuccess={fetchColleges}
                allUsers={allUsers}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading ? (
            <div className="text-center py-8">
              <Loader2 className="h-8 w-8 animate-spin mx-auto text-primary" />
              <p className="text-sm text-muted-foreground mt-2">Loading colleges...</p>
            </div>
          ) : filteredColleges.length === 0 ? (
            <div className="text-center py-8">
              <GraduationCap className="h-12 w-12 mx-auto text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground mt-2">No colleges found</p>
            </div>
          ) : (
            filteredColleges.map(college => (
              <CollegeManagementCard
                key={college.id}
                college={college}
                allUsers={allUsers}
                allTasks={allTasks}
                onDelete={() => handleDeleteCollege(college.id, college.name)}
                onUpdate={fetchColleges}
              />
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
