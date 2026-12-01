import type {BuilderContactGroup} from './builder-contacts';
export type OpportunityStatus = 'pending' | 'review' | 'approved' | 'rejected' | 'expired';
export type OpportunityTeam = {id:number; name:string};
export type OpportunityUser = {id:number; name:string; teamId?:number|null; teamIds?:number[]; role?:string};
export type OpportunityRegion = {code:string; origin:string; timezone?:string};
export type Opportunity = {
  id:string; project:string; builders:string[]; builderContacts?:BuilderContactGroup[]; region:string; location:string;
  due:string; workingScope:string; remarks:string; link?:string;
  value:number|null; distanceKm:number|null; distanceOrigin:string;
  category?:string; budget?:string; addedDate?:string; sourceData?:Record<string,unknown>;sourceStatus?:OpportunityStatus;
  status:OpportunityStatus; finalOutcome?:string; documentsAvailable?:boolean; assignedTeamIds:number[]; assignedUserIds:number[];
  editorTeamIds:number[]; editorUserIds:number[]; createdBy:number; createdByName:string;
  createdAt:string; updatedAt?:string; updatedByName?:string; approvedByName?:string; rejectedByName?:string;
  decisionReason?:string; decisionByName?:string; decisionAt?:string; deletedAt?:string;
  quoteStatus?:'quoted'|'not_quoted'; submissionIds?:string[]; quotedValue?:number;
  linkedProjectName?:string; linkedAt?:string; linkedByName?:string; quoteNote?:string; quoteNo?:string; submittedDate?:string; quotedAt?:string;
  quotedBy?:number; quotedByName?:string; quotedBuilders?:string[]; submittedByTeamId?:number|null;
  estimatorProjectId?:number; revision:number; permissions:{edit:boolean; assign:boolean; manage:boolean; approve:boolean; quote?:boolean; createEstimate?:boolean};
};
export type OpportunityActivity = {
  id:number; action:string; actorId:number; actorName:string; createdAt:string;
  details:Record<string,unknown>;
};
export type RevisionBuilder = {id:string;builder:string;quoteRevision?:{due:string;value:number|null}|null};
export type OpportunityJourney = {
  position:string;
  nextAction:{title:string;description:string;submissionId:string|null};
  created:{at:string;by:string};decision:{status:OpportunityStatus;at:string;by:string};
  quotation:{status:'pending'|'quoted'|'not_quoted';value:number|null;quoteNo:string;submittedDate:string;linkedTenderName:string;submissionCount:number;builderSubmissions?:RevisionBuilder[];missingSubmissions:boolean};
  chaseUp:{started:boolean;updates:number;pendingReminders:number;overdueReminders:number;latest:{date:string;note:string;method:string;author:string}|null;nextFollowUp:{due:string;note:string}|null};
  outcome:{key:string;label:string;completed:boolean;detail:string};
  estimatorProject:{id:number;name:string;available:boolean}|null;
};
export type OpportunityDetail = {opportunity:Opportunity; journey?:OpportunityJourney; activity:OpportunityActivity[];activityTotal?:number;hasMoreActivity?:boolean;nextActivityCursor?:number|null};
export type OpportunityList = {
  categories?:string[]; items:Opportunity[]; latestOpportunity?:Opportunity|null; total:number; page:number; pageSize:number;
  counts:Record<OpportunityStatus|'all'|'closed',number>; quoteCounts?:{quoted:number;needsQuote:number}; regions:OpportunityRegion[];
  teams:OpportunityTeam[]; users:OpportunityUser[]; builders:string[];
  teamCounts:{id:number; name:string; count:number}[]; canApprove:boolean;
};
export type TenderNotification = {
  id:string; kind:string; title:string; message:string; createdAt:string; read:boolean;
  opportunityId?:string; submissionId?:string; due?:string;
};
export type NotificationList = {
  items:TenderNotification[]; unread:number; unreadCount:number; total:number;
  page?:number; pageSize?:number;
};
export const opportunityStatusLabels:Record<OpportunityStatus,string> = {
  pending:'Awaiting approval', review:'In Review', approved:'Approved', rejected:'Rejected', expired:'Expired',
};
export function opportunityDate(value?:string) {
  if (!value) return 'No deadline';
  return new Date(value.slice(0,10)+'T12:00:00').toLocaleDateString('en-AU', {day:'numeric',month:'short',year:'numeric'});
}
