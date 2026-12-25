import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { signIn as amplifySignIn, signOut as amplifySignOut, signUp as amplifySignUp, confirmSignUp as amplifyConfirmSignUp, resendSignUpCode as amplifyResendSignUpCode, resetPassword as amplifyResetPassword, confirmResetPassword as amplifyConfirmResetPassword, getCurrentUser, fetchAuthSession, type SignUpOutput } from 'aws-amplify/auth';
import { uploadData } from 'aws-amplify/storage';
import { User } from '@/data/mockData';
import { createUserProfile, getUserProfile, hasCreatedProfileThisSession } from '@/lib/userProfile';
import { isOrganiserEmail } from '@/lib/adminUtils';
import { getUserRoles } from '@/lib/userRoles';
import { UnconfirmedAccountError, messageOf, nameOf } from '@/lib/authErrors';

// Re-throw with a readable message but keep Cognito's error name (for example
// UsernameExistsException), which the auth pages branch on.
function authError(error: unknown, fallback: string): Error {
  const wrapped = new Error(messageOf(error, fallback));
  const name = nameOf(error);
  if (name) wrapped.name = name;
  return wrapped;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  signIn: (email: string, password: string, skipProfileFetch?: boolean) => Promise<void>;
  signUp: (email: string, password: string, name: string) => Promise<SignUpOutput>;
  confirmSignUp: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  resendConfirmationCode: (email: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  confirmResetPassword: (email: string, code: string, newPassword: string) => Promise<void>;
  uploadProfilePhoto: (file: File, userId: string) => Promise<string>;
  refreshUser: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Transform a DynamoDB profile record into the app's User.
  const toAppUser = (profile: User, email: string, communityRoleValues: string[]): User => {
    // Determine role: organiser emails or community role assignments get priority.
    // `role` is single-valued, so the order here is the precedence order —
    // broader access wins, since an organiser can already do everything a
    // judge can.
    let role = profile.role || 'member';
    
    if (isOrganiserEmail(email) || communityRoleValues.includes('organiser')) {
      role = 'organiser';
    } else if (communityRoleValues.includes('admin')) {
      role = 'admin';
    } else if (communityRoleValues.includes('judge')) {
      // Without this, assigning the judge role in the members tab would have no
      // effect: it would never reach user.role and the UI could not gate on it.
      role = 'judge';
    } else if (communityRoleValues.includes('speaker')) {
      role = 'speaker';
    }
    
    return {
      id: profile.userId || profile.id,
      email: profile.email,
      name: profile.name,
      avatar: profile.avatar || '',
      points: profile.points || 0,
      redeemablePoints: profile.redeemablePoints ?? profile.points ?? 0,
      rank: profile.rank || 0,
      badges: profile.badges || [],
      joinedDate: profile.joinedDate || new Date().toISOString(),
      role,
      communityRoles: communityRoleValues,
      bio: profile.bio,
      designation: profile.designation,
      company: (profile as any).companyName || profile.company,
      linkedIn: profile.linkedIn,
      github: profile.github,
      twitter: profile.twitter,
      meetupVerified: !!profile.meetupVerified || 
                      profile.meetupVerificationStatus === 'approved' || 
                      (profile.pointActivities && profile.pointActivities.some((pa: any) => 
                        pa.type === 'signup' || 
                        pa.type === 'meetup_verification' ||
                        pa.reason?.toLowerCase().includes('meetup')
                      )) || 
                      isOrganiserEmail(profile.email),
      meetupVerificationStatus: profile.meetupVerificationStatus,
      meetupEmail: profile.meetupEmail,
      pointActivities: profile.pointActivities || [],
    } as User;
  };

  // A Cognito account can exist with no users-table row: signup creates the
  // login at the code-confirmation step but only writes the profile at the very
  // end, so anyone who drops off in between (or whose final save fails) can
  // still sign in, yet every profile save, Meetup verification included, then
  // fails with "User not found". Create the missing row from the ID token
  // (signup sets the name and email attributes). Returns the new record, or
  // null if it could not be created.
  const createMissingProfile = async (userId: string, fallbackEmail: string): Promise<User | null> => {
    // Never write over a row this tab created or is creating: see
    // hasCreatedProfileThisSession in lib/userProfile.
    if (hasCreatedProfileThisSession(userId)) return null;
    try {
      const session = await fetchAuthSession();
      const claims = session.tokens?.idToken?.payload;
      const tokenEmail = claims?.email;
      const tokenName = claims?.name;
      const email = typeof tokenEmail === 'string' && tokenEmail ? tokenEmail : fallbackEmail;
      if (!email) return null;
      const name = typeof tokenName === 'string' && tokenName.trim()
        ? tokenName.trim()
        : email.split('@')[0];

      const result = await createUserProfile({ userId, email, name });
      return result.user ?? null;
    } catch (error) {
      console.error('Failed to create missing user profile:', error);
      return null;
    }
  };

  // Fetch user profile from DynamoDB
  const fetchUserProfile = async (userId: string, email: string): Promise<User | null> => {
    // Roles load concurrently with the profile; a roles failure never blocks sign-in.
    const communityRoleValues: Promise<string[]> = getUserRoles(userId)
      .then((roles) => roles.map((r) => r.role))
      .catch(() => []);

    try {
      const profile = await getUserProfile(userId);
      return toAppUser(profile, email, await communityRoleValues);
    } catch (error: any) {
      console.error('Failed to fetch user profile:', error);
      
      // If profile doesn't exist in DB (404), return a basic user object
      // This can happen if user just signed up but profile creation failed
      if (error.message?.includes('not found') || error.message?.includes('404')) {
        // users-crud answers a missing row with 404 {"error":"User not found"}:
        // create the row so the member can actually save and verify.
        if (/user not found/i.test(error.message)) {
          const created = await createMissingProfile(userId, email);
          if (created) return toAppUser(created, email, await communityRoleValues);
        }

        const role = isOrganiserEmail(email) ? 'organiser' : 'member';
        return {
          id: userId,
          email: email,
          name: email.split('@')[0],
          avatar: '',
          points: 0,
          redeemablePoints: 0,
          rank: 0,
          badges: [],
          joinedDate: new Date().toISOString(),
          role,
        } as User;
      }
      
      // For other errors, return null
      return null;
    }
  };

  // Check authentication status on mount
  useEffect(() => {
    checkAuthStatus();
  }, []);

  const checkAuthStatus = async () => {
    try {
      const currentUser = await getCurrentUser();
      const session = await fetchAuthSession();
      
      if (currentUser && session.tokens) {
        const userId = currentUser.userId;
        const email = currentUser.signInDetails?.loginId || '';
        const profile = await fetchUserProfile(userId, email);
        setUser(profile);
      } else {
        setUser(null);
      }
    } catch (error) {
      // User is not authenticated
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  };

  const signIn = async (email: string, password: string, skipProfileFetch?: boolean) => {
    try {
      const output = await amplifySignIn({ username: email, password });
      
      if (output.isSignedIn) {
        const currentUser = await getCurrentUser();
        const userId = currentUser.userId;
        
        if (skipProfileFetch) {
          // During signup, skip profile fetch since it doesn't exist yet
          const role = isOrganiserEmail(email) ? 'organiser' : 'member';
          setUser({
            id: userId,
            email: email,
            name: email.split('@')[0],
            avatar: '',
            points: 0,
            redeemablePoints: 0,
            rank: 0,
            badges: [],
            joinedDate: new Date().toISOString(),
            role,
          } as User);
        } else {
          // Try to fetch profile, but don't fail if it doesn't exist yet
          try {
            const profile = await fetchUserProfile(userId, email);
            setUser(profile);
          } catch (error) {
            // Set a basic user object temporarily
            const role = isOrganiserEmail(email) ? 'organiser' : 'member';
            setUser({
              id: userId,
              email: email,
              name: email.split('@')[0],
              avatar: '',
              points: 0,
              redeemablePoints: 0,
              rank: 0,
              badges: [],
              joinedDate: new Date().toISOString(),
              role,
            } as User);
          }
        }
      } else if (output.nextStep.signInStep === 'CONFIRM_SIGN_UP') {
        // Right password, but the email code was never entered. Cognito only
        // reports this after accepting the password.
        throw new UnconfirmedAccountError();
      } else {
        // No other extra step (MFA, new password) is enabled for this pool. Say
        // so rather than reporting a sign-in that did not happen.
        throw new Error(`Sign-in needs an extra step (${output.nextStep.signInStep}). Please contact the organisers.`);
      }
    } catch (error: any) {
      if (error instanceof UnconfirmedAccountError) throw error;
      console.error('Sign in error:', error);
      throw authError(error, 'Failed to sign in');
    }
  };

  const signUp = async (email: string, password: string, name: string): Promise<SignUpOutput> => {
    try {
      const output = await amplifySignUp({
        username: email,
        password,
        options: {
          userAttributes: {
            email,
            name,
          },
        },
      });
      return output;
    } catch (error: any) {
      console.error('Sign up error:', error);
      throw authError(error, 'Failed to sign up');
    }
  };

  const confirmSignUp = async (email: string, code: string) => {
    try {
      await amplifyConfirmSignUp({
        username: email,
        confirmationCode: code,
      });
    } catch (error: any) {
      console.error('Confirm sign up error:', error);
      throw authError(error, 'Failed to confirm sign up');
    }
  };

  const signOut = async () => {
    try {
      await amplifySignOut();
      setUser(null);
    } catch (error: any) {
      console.error('Sign out error:', error);
      throw new Error(error.message || 'Failed to sign out');
    }
  };

  const resendConfirmationCode = async (email: string) => {
    try {
      await amplifyResendSignUpCode({ username: email });
    } catch (error: any) {
      console.error('Resend code error:', error);
      throw authError(error, 'Failed to resend confirmation code');
    }
  };

  const resetPassword = async (email: string) => {
    try {
      await amplifyResetPassword({ username: email });
    } catch (error: any) {
      console.error('Reset password error:', error);
      throw authError(error, 'Failed to send password reset code');
    }
  };

  const confirmResetPassword = async (email: string, code: string, newPassword: string) => {
    try {
      await amplifyConfirmResetPassword({
        username: email,
        confirmationCode: code,
        newPassword,
      });
    } catch (error: any) {
      console.error('Confirm reset password error:', error);
      throw new Error(error.message || 'Failed to reset password');
    }
  };

  const uploadProfilePhoto = async (file: File, userId: string): Promise<string> => {
    try {
      // Check if user is authenticated
      const currentUser = await getCurrentUser();
      if (!currentUser) {
        throw new Error('User must be authenticated to upload photos');
      }

      const fileName = `${userId}-${Date.now()}-${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
      
      // Try to upload using Amplify Storage
      // Note: This requires Cognito Identity Pool to be configured
      // If it fails, we'll fall back to base64
      try {
        const result = await uploadData({
          key: `profiles/${fileName}`,
          data: file,
          options: {
            contentType: file.type,
            onProgress: ({ transferredBytes, totalBytes }) => {
              // Upload progress tracking
              if (totalBytes) {
                const progress = (transferredBytes / totalBytes) * 100;
              }
            },
          },
        }).result;

        const bucketName = import.meta.env.VITE_S3_BUCKET_NAME;
        const region = import.meta.env.VITE_AWS_REGION;
        const photoUrl = `https://${bucketName}.s3.${region}.amazonaws.com/profiles/${fileName}`;
        
        return photoUrl;
      } catch (storageError: any) {
        // If Storage upload fails (no Identity Pool), convert to base64
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      }
    } catch (error: any) {
      console.error('Upload error:', error);
      throw new Error(error.message || 'Failed to upload photo');
    }
  };

  const refreshUser = async () => {
    try {
      const currentUser = await getCurrentUser();
      const email = currentUser.signInDetails?.loginId || '';
      const userId = currentUser.userId;
      const profile = await fetchUserProfile(userId, email);
      setUser(profile);
    } catch (error) {
      console.error('Failed to refresh user:', error);
    }
  };

  const deleteAccount = async () => {
    try {
      if (!user) {
        throw new Error('User must be authenticated to delete account');
      }
      
      const { deleteUserProfile } = await import('@/lib/userProfile');
      const result = await deleteUserProfile(user.id);
      
      if (result.success) {
        await amplifySignOut();
        setUser(null);
      } else {
        throw new Error(result.message || 'Failed to delete account');
      }
    } catch (error: any) {
      console.error('Delete account error:', error);
      throw new Error(error.message || 'Failed to delete account');
    }
  };

  const value: AuthContextType = {
    user,
    isLoading,
    isAuthenticated: !!user,
    signIn,
    signUp,
    confirmSignUp,
    signOut,
    resendConfirmationCode,
    resetPassword,
    confirmResetPassword,
    uploadProfilePhoto,
    refreshUser,
    deleteAccount,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
