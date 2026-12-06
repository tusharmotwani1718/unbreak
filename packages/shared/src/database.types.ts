export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      answers: {
        Row: {
          attempt_id: string
          question_id: string
          selected_option_id: string | null
          seq: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          question_id: string
          selected_option_id?: string | null
          seq?: number
          updated_at?: string
        }
        Update: {
          attempt_id?: string
          question_id?: string
          selected_option_id?: string | null
          seq?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "answers_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "answers_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      attempts: {
        Row: {
          client_id: string | null
          confirmed_up_to: number
          created_at: string
          deadline_at: string
          device_mode: string | null
          device_mode_since: string | null
          device_pending: number | null
          exam_id: string
          final_hash: string | null
          furthest_section: number
          hash_matches: boolean | null
          id: string
          last_seen_at: string | null
          started_at: string
          status: Database["public"]["Enums"]["attempt_status"]
          student_id: string
          submitted_at: string | null
        }
        ComputedFields: never
        Insert: {
          client_id?: string | null
          confirmed_up_to?: number
          created_at?: string
          deadline_at: string
          device_mode?: string | null
          device_mode_since?: string | null
          device_pending?: number | null
          exam_id: string
          final_hash?: string | null
          furthest_section?: number
          hash_matches?: boolean | null
          id?: string
          last_seen_at?: string | null
          started_at?: string
          status?: Database["public"]["Enums"]["attempt_status"]
          student_id: string
          submitted_at?: string | null
        }
        Update: {
          client_id?: string | null
          confirmed_up_to?: number
          created_at?: string
          deadline_at?: string
          device_mode?: string | null
          device_mode_since?: string | null
          device_pending?: number | null
          exam_id?: string
          final_hash?: string | null
          furthest_section?: number
          hash_matches?: boolean | null
          id?: string
          last_seen_at?: string | null
          started_at?: string
          status?: Database["public"]["Enums"]["attempt_status"]
          student_id?: string
          submitted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attempts_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attempts_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      exams: {
        Row: {
          created_at: string
          created_by: string | null
          description: string
          duration_seconds: number
          id: string
          published: boolean
          starts_at: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string
          duration_seconds: number
          id?: string
          published?: boolean
          starts_at?: string | null
          title: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string
          duration_seconds?: number
          id?: string
          published?: boolean
          starts_at?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "exams_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      media: {
        Row: {
          alt: string
          created_at: string
          height: number
          high_bytes: number
          id: string
          key: string
          low_bytes: number
          question_id: string
          width: number
        }
        ComputedFields: never
        Insert: {
          alt?: string
          created_at?: string
          height: number
          high_bytes: number
          id?: string
          key: string
          low_bytes: number
          question_id: string
          width: number
        }
        Update: {
          alt?: string
          created_at?: string
          height?: number
          high_bytes?: number
          id?: string
          key?: string
          low_bytes?: number
          question_id?: string
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "media_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: true
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      mode_log: {
        Row: {
          attempt_id: string
          device_at: string
          id: number
          mode: string
          previous: string | null
          reason: string | null
          received_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          device_at: string
          id?: never
          mode: string
          previous?: string | null
          reason?: string | null
          received_at?: string
        }
        Update: {
          attempt_id?: string
          device_at?: string
          id?: never
          mode?: string
          previous?: string | null
          reason?: string | null
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mode_log_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string
          id: string
          role: Database["public"]["Enums"]["user_role"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name?: string
          id: string
          role?: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          created_at?: string
          full_name?: string
          id?: string
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: []
      }
      questions: {
        Row: {
          created_at: string
          id: string
          options: NonNullable<Json>
          position: number
          prompt: string
          section_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          options: NonNullable<Json>
          position: number
          prompt: string
          section_id: string
        }
        Update: {
          created_at?: string
          id?: string
          options?: NonNullable<Json>
          position?: number
          prompt?: string
          section_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "questions_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "sections"
            referencedColumns: ["id"]
          },
        ]
      }
      section_log: {
        Row: {
          at: string
          attempt_id: string
          device_at: string | null
          id: number
          kind: string
          position: number
        }
        ComputedFields: never
        Insert: {
          at?: string
          attempt_id: string
          device_at?: string | null
          id?: never
          kind: string
          position: number
        }
        Update: {
          at?: string
          attempt_id?: string
          device_at?: string | null
          id?: never
          kind?: string
          position?: number
        }
        Relationships: [
          {
            foreignKeyName: "section_log_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      sections: {
        Row: {
          created_at: string
          exam_id: string
          id: string
          position: number
          title: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          exam_id: string
          id?: string
          position: number
          title: string
        }
        Update: {
          created_at?: string
          exam_id?: string
          id?: string
          position?: number
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "sections_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      sync_log: {
        Row: {
          at: string
          attempt_id: string
          events: number
          first_seq: number
          id: number
          last_seq: number
          made_from: string | null
          made_to: string | null
          mode: string | null
        }
        ComputedFields: never
        Insert: {
          at?: string
          attempt_id: string
          events: number
          first_seq: number
          id?: never
          last_seq: number
          made_from?: string | null
          made_to?: string | null
          mode?: string | null
        }
        Update: {
          at?: string
          attempt_id?: string
          events?: number
          first_seq?: number
          id?: never
          last_seq?: number
          made_from?: string | null
          made_to?: string | null
          mode?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sync_log_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      answer_sheet_hash: { Args: { p_attempt_id: string }; Returns: string }
      attempt_grace_seconds: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      claim_attempt: {
        Args: {
          p_attempt_id: string
          p_client_id: string
          p_student_id: string
        }
        Returns: Json
      }
      compact_positions: { Args: { p_exam_id: string }; Returns: undefined }
      expire_due_attempts: {
        Args: { p_student_id: string }
        Returns: undefined
      }
      lobby_lead_seconds: { Args: Record<PropertyKey, never>; Returns: number }
      lock_open_attempt: {
        Args: { p_attempt_id: string; p_student_id: string }
        Returns: {
          client_id: string | null
          confirmed_up_to: number
          created_at: string
          deadline_at: string
          device_mode: string | null
          device_mode_since: string | null
          device_pending: number | null
          exam_id: string
          final_hash: string | null
          furthest_section: number
          hash_matches: boolean | null
          id: string
          last_seen_at: string | null
          started_at: string
          status: Database["public"]["Enums"]["attempt_status"]
          student_id: string
          submitted_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "attempts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      move_question: {
        Args: { p_direction: number; p_question_id: string }
        Returns: undefined
      }
      move_section: {
        Args: { p_direction: number; p_section_id: string }
        Returns: undefined
      }
      release_key: {
        Args: {
          p_attempt_id: string
          p_position: number
          p_reason: string
          p_student_id: string
        }
        Returns: number
      }
      server_now: { Args: Record<PropertyKey, never>; Returns: string }
      start_attempt: {
        Args: { p_exam_id: string; p_student_id: string }
        Returns: {
          client_id: string | null
          confirmed_up_to: number
          created_at: string
          deadline_at: string
          device_mode: string | null
          device_mode_since: string | null
          device_pending: number | null
          exam_id: string
          final_hash: string | null
          furthest_section: number
          hash_matches: boolean | null
          id: string
          last_seen_at: string | null
          started_at: string
          status: Database["public"]["Enums"]["attempt_status"]
          student_id: string
          submitted_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "attempts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sync_events: {
        Args: {
          p_attempt_id: string
          p_client_id: string
          p_events: Json
          p_status?: Json
          p_student_id: string
        }
        Returns: Json
      }
    }
    Enums: {
      attempt_status: "in_progress" | "submitted" | "expired"
      user_role: "admin" | "student"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      attempt_status: ["in_progress", "submitted", "expired"],
      user_role: ["admin", "student"],
    },
  },
} as const
