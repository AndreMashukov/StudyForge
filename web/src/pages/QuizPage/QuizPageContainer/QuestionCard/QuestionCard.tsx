import React from 'react';
import { useSelector } from 'react-redux';
import { Check, X } from 'lucide-react';
import { Card, CardContent } from '../../../../components/ui/Card';
import { Button } from '../../../../components/ui/Button';
import { cn } from '../../../../lib/utils';
import { QuizQuestionHeader } from '../../../../components/QuizQuestionHeader';
import { MathText } from '../../../../components/MathText';
import {
  selectQuizState,
  selectProgress,
} from '../../../../store/slices/quizPageSlice';
import { IQuestionCard } from './IQuestionCard';

export const QuestionCard: React.FC<IQuestionCard> = ({
  question,
  selectedAnswer,
  showFeedback,
  onAnswerSelect,
  onNextQuestion,
  isLastQuestion,
  className,
  backAction,
}) => {
  const quizState = useSelector(selectQuizState);
  const progress = useSelector(selectProgress);

  const currentQuestion = quizState.currentQuestionIndex + 1;
  const totalQuestions = quizState.questions.length;
  const answeredCount = quizState.answers.length;

  const getOptionButtonClass = (optionIndex: number) => {
    const baseClass = "w-full text-left p-4 rounded-xl border transition-all duration-200 hover:scale-[1.01] transform ";
    
    if (selectedAnswer === null) {
      return cn(baseClass, "bg-card border-border hover:bg-muted hover:border-muted-foreground text-foreground");
    } else if (optionIndex === question.correct) {
      return cn(baseClass, "bg-success/10 border-success text-success");
    } else if (optionIndex === selectedAnswer && optionIndex !== question.correct) {
      return cn(baseClass, "bg-destructive/10 border-destructive text-destructive");
    } else {
      return cn(baseClass, "bg-card border-border text-muted-foreground");
    }
  };

  return (
    <Card className={cn('w-full overflow-hidden', className)}>
      <QuizQuestionHeader
        progress={progress}
        currentQuestion={currentQuestion}
        totalQuestions={totalQuestions}
        score={quizState.score}
        answeredCount={answeredCount}
        questionText={question.question}
        hint={question.hint}
        leadingAction={backAction}
      />

      <CardContent className="space-y-3">
        {question.options.map((option, index) => (
          <button
            key={index}
            onClick={() => onAnswerSelect(index)}
            className={getOptionButtonClass(index)}
            disabled={selectedAnswer !== null}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm leading-relaxed">
                <MathText text={option} />
              </span>
              {selectedAnswer !== null && (
                <div className="ml-4 flex-shrink-0">
                  {index === question.correct ? (
                    <Check className="w-5 h-5 text-success" />
                  ) : index === selectedAnswer ? (
                    <X className="w-5 h-5 text-destructive" />
                  ) : null}
                </div>
              )}
            </div>
          </button>
        ))}

        {showFeedback && (
          <Card className="mt-6 bg-muted/30 border-border/50">
            <CardContent className="p-4">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                {selectedAnswer === question.correct ? (
                  <Check className="h-4 w-4 text-success" />
                ) : (
                  <X className="h-4 w-4 text-destructive" />
                )}
                {selectedAnswer === question.correct ? 'Correct!' : 'Incorrect'}
              </h3>
            </CardContent>
          </Card>
        )}

        {showFeedback && (
          <div className="space-y-3 mt-6">
            <Button
              onClick={onNextQuestion}
              className="w-full"
              size="lg"
            >
              {isLastQuestion ? 'View Results' : 'Next Question'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
