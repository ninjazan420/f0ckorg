import { UserCard, type UserListItem } from "./UserCard";

/**
 * Das Grid der /users-Liste — ebenfalls rein präsentational und ohne Hooks.
 *
 * Wird von der Client-Liste (UserList.tsx) und von der serverseitig
 * gerenderten ersten Seite (page.tsx) benutzt, damit der Wrapper (die
 * Grid-Klassen) in beiden Fällen derselbe Code ist.
 */
export interface UsersListProps {
  users: UserListItem[];
  isAdmin?: boolean;
  isSelected?: (user: UserListItem) => boolean;
  onToggleSelect?: (username: string) => void;
}

export function UsersList({
  users,
  isAdmin = false,
  isSelected,
  onToggleSelect,
}: UsersListProps) {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {users.map((user) => (
        <UserCard
          key={user.username}
          user={user}
          isAdmin={isAdmin}
          selected={isSelected ? isSelected(user) : false}
          onToggleSelect={onToggleSelect}
        />
      ))}
    </div>
  );
}
